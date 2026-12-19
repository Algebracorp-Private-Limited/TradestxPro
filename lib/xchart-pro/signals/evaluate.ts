/**
 * Signal evaluator (S.01). Interprets the fixed templates of `registry.ts` over a bar series.
 *
 * Guarantees:
 * - Causal: the decision at bar t reads only bars ≤ t (filters and higher-timeframe confirmation included), so a
 *   confirmed signal never moves or disappears when later bars arrive.
 * - Confirmed by default: only completed bars produce signals. Signals on the forming bar are returned only when
 *   `includeDeveloping` is set, are marked `developing`, and may disappear before the bar closes.
 * - No warm-up or missing-data signals: any non-finite input on the bars a template reads means no signal.
 * - Each confirmed signal records the time it became available (the close of its bar), not only the candle time.
 * - Duplicate suppression (same direction twice without the opposite in between) and a cooldown in bars after any signal.
 * - Stale data: when the last completed bar is older than `staleAfterBars` periods, developing signals are withheld
 *   and the run is flagged stale.
 * The reference price is the signal bar's close; it is not an execution price.
 */
import { CHART_INDICATOR_BY_ID } from "../../ta/chart-catalog.ts";
import type { Bar } from "../../ta/catalog.ts";
import { pivots, type OBar } from "../analytics/core.ts";
import { resample } from "../analytics/trend.ts";
import { ok, unavailable, type Result } from "../contracts/provenance.ts";
import { needsVolume, type SignalRule, type SignalTemplate } from "./registry.ts";

export type SignalDirection = "bullish" | "bearish";
export type Signal = {
  ruleId: string;
  indicator: string;
  direction: SignalDirection;
  index: number;
  /** Candle open time (unix seconds). */
  time: number;
  /** When the signal became available: the close of its bar (unix seconds), or null when the bar length is unknown. */
  availableAt: number | null;
  /** Close of the signal bar. A reference, not an execution price. */
  referencePrice: number;
  status: "confirmed" | "developing";
  /** Values of the outputs the template reads, on the signal bar and the bar before. */
  values: Record<string, { current: number; previous: number }>;
  /** Filters this signal passed. */
  filters: string[];
};

export type SignalOptions = {
  /** Source indicator settings (the chart's); unset keys use the indicator defaults, then the rule's overrides. */
  params?: Record<string, number>;
  /** Level overrides for level-exit rules. */
  levels?: { lower?: number; upper?: number };
  /** Number of leading bars that are complete; bars after it are forming. Defaults to all bars. */
  completed?: number;
  includeDeveloping?: boolean;
  /** Bars that must pass after a confirmed signal before the next one (either direction). */
  cooldownBars?: number;
  /** Drop a signal that repeats the previous signal's direction (default true). */
  suppressDuplicates?: boolean;
  intraday?: boolean;
  /** Seconds per bar (null when unknown). */
  barSeconds?: number | null;
  now?: number;
  staleAfterBars?: number;
};

export type SignalRun = {
  signals: Signal[]; stale: boolean; firstValidIndex: number | null; completed: number;
  /**
   * Bars from `firstValidIndex` on where no decision could be made: a candle or template value is missing, or the
   * template fired but a filter's evidence (trend EMA, volume average, gate, higher timeframe) was not available yet.
   * No signal is reported on them; they are unknown, not "no signal".
   */
  undecided?: number[];
};

type Outs = Record<string, number[]>;
const fin = Number.isFinite;

/**
 * Display-only settings, reset for signal calculation so that what the chart shows never changes the signals. A negative
 * VWAP offset would draw bar t with VWAP from later bars, and "hide on 1D" would remove the series; band, zone and
 * lagging-span switches only add or remove drawn lines.
 */
export const PRESENTATION_ONLY: Readonly<Record<string, Record<string, number>>> = {
  vwap: { offset: 0, hideDaily: 0, band1: 1, band2: 1, band3: 1 },
  ichimoku: { chikou: 0 },
  rsi: { zones: 1, band: 1, bg: 0 },
};

function compute(indicator: string, bars: readonly Bar[], params: Record<string, number>, intraday: boolean): Outs {
  const def = CHART_INDICATOR_BY_ID[indicator];
  const p = { ...Object.fromEntries(def.params.map((x) => [x.key, x.default])), ...params, ...(PRESENTATION_ONLY[indicator] ?? {}) };
  return Object.fromEntries(def.compute(bars as Bar[], p, { intraday }).map((o) => [o.key, o.values]));
}

/** True when a select setting (such as the source) of the indicator is set to volume. */
export function readsVolumeSource(indicator: string, params: Record<string, number>): boolean {
  const def = CHART_INDICATOR_BY_ID[indicator];
  return def.params.some((p) => p.kind === "select" && /volume/i.test(p.options?.[params[p.key] ?? p.default] ?? ""));
}

/** Output keys a template reads (and the derived series it needs). */
export function templateInputs(t: SignalTemplate): string[] {
  switch (t.kind) {
    case "price-cross": return [t.line];
    case "line-cross": case "cloud-break": return [t.a, t.b];
    case "zero-cross": case "level-exit": case "hist-turn": case "divergence": return [t.a];
    case "band-reentry": case "band-breakout": return [t.upper, t.lower];
    case "side-flip": return [t.up, t.down];
    case "dir-flip": return [t.dir];
    case "stop-cross": return [t.long, t.short];
    case "self-ma-cross": return [t.a, "__ma"];
    case "fast-slow": return ["__fast", "__slow"];
  }
}

/** Series for a template: the indicator outputs plus derived series (own SMA, fast/slow copies). */
function seriesFor(rule: SignalRule, bars: readonly Bar[], params: Record<string, number>, intraday: boolean): Outs {
  const t = rule.template;
  const base = { ...(rule.params ?? {}), ...params };
  if (t.kind === "fast-slow") {
    const f = compute(rule.indicator, bars, { ...base, [t.lengthKey]: t.fast }, intraday)[t.output];
    const s = compute(rule.indicator, bars, { ...base, [t.lengthKey]: t.slow }, intraday)[t.output];
    return { __fast: f, __slow: s };
  }
  const o = compute(rule.indicator, bars, base, intraday);
  if (t.kind === "self-ma-cross") {
    const a = o[t.a] ?? [], ma = new Array<number>(a.length).fill(NaN);
    let sum = 0, cnt = 0;
    for (let i = 0; i < a.length; i++) {
      // Rolling mean over the last `length` finite values of a contiguous finite run.
      if (!fin(a[i])) { sum = 0; cnt = 0; continue; }
      sum += a[i]; cnt++;
      if (cnt > t.length) { sum -= a[i - t.length]; cnt = t.length; }
      if (cnt === t.length) ma[i] = sum / t.length;
    }
    o.__ma = ma;
  }
  return o;
}

const crossUp = (a: number[], b: number[] | number, i: number) => {
  const b0 = typeof b === "number" ? b : b[i], b1 = typeof b === "number" ? b : b[i - 1];
  return fin(a[i]) && fin(a[i - 1]) && fin(b0) && fin(b1) ? (a[i] > b0 && a[i - 1] <= b1 ? 1 : a[i] < b0 && a[i - 1] >= b1 ? -1 : 0) : NaN;
};

/**
 * +1 bullish, −1 bearish, 0 none, NaN when an input is missing at bar i. Divergence is handled separately.
 */
function fire(t: SignalTemplate, s: Outs, close: number[], i: number, levels?: { lower?: number; upper?: number }): number {
  if (i < 1) return NaN;
  switch (t.kind) {
    case "price-cross": return crossUp(close, s[t.line], i);
    case "line-cross": return crossUp(s[t.a], s[t.b], i);
    case "zero-cross": return crossUp(s[t.a], t.level ?? 0, i);
    case "self-ma-cross": return crossUp(s[t.a], s.__ma, i);
    case "fast-slow": return crossUp(s.__fast, s.__slow, i);
    case "level-exit": {
      const a = s[t.a], lo = levels?.lower ?? t.lower, hi = levels?.upper ?? t.upper;
      if (!fin(a[i]) || !fin(a[i - 1])) return NaN;
      return a[i] > lo && a[i - 1] <= lo ? 1 : a[i] < hi && a[i - 1] >= hi ? -1 : 0;
    }
    case "band-reentry": {
      const u = s[t.upper], l = s[t.lower];
      if (![u[i], u[i - 1], l[i], l[i - 1], close[i], close[i - 1]].every(fin)) return NaN;
      return close[i] > l[i] && close[i - 1] <= l[i - 1] ? 1 : close[i] < u[i] && close[i - 1] >= u[i - 1] ? -1 : 0;
    }
    case "band-breakout": {
      if (i < 2) return NaN;
      const u = s[t.upper], l = s[t.lower];
      if (![u[i - 1], u[i - 2], l[i - 1], l[i - 2], close[i], close[i - 1]].every(fin)) return NaN;
      return close[i] > u[i - 1] && close[i - 1] <= u[i - 2] ? 1 : close[i] < l[i - 1] && close[i - 1] >= l[i - 2] ? -1 : 0;
    }
    case "side-flip": {
      const u = s[t.up], d = s[t.down];
      if (!(fin(u[i]) || fin(d[i])) || !(fin(u[i - 1]) || fin(d[i - 1]))) return NaN;
      return fin(u[i]) && fin(d[i - 1]) && !fin(u[i - 1]) ? 1 : fin(d[i]) && fin(u[i - 1]) && !fin(d[i - 1]) ? -1 : 0;
    }
    case "dir-flip": {
      const d = s[t.dir];
      if (!fin(d[i]) || !fin(d[i - 1])) return NaN;
      return d[i] > 0 && d[i - 1] < 0 ? 1 : d[i] < 0 && d[i - 1] > 0 ? -1 : 0;
    }
    case "stop-cross": {
      const up = crossUp(close, s[t.short], i), dn = crossUp(close, s[t.long], i);
      if (!fin(up) && !fin(dn)) return NaN;
      return up === 1 ? 1 : dn === -1 ? -1 : 0;
    }
    case "hist-turn": {
      if (i < 2) return NaN;
      const h = s[t.a];
      if (![h[i], h[i - 1], h[i - 2]].every(fin)) return NaN;
      return h[i] < 0 && h[i] > h[i - 1] && h[i - 1] <= h[i - 2] ? 1 : h[i] > 0 && h[i] < h[i - 1] && h[i - 1] >= h[i - 2] ? -1 : 0;
    }
    case "cloud-break": {
      const a = s[t.a], b = s[t.b];
      if (![a[i], a[i - 1], b[i], b[i - 1], close[i], close[i - 1]].every(fin)) return NaN;
      const top0 = Math.max(a[i], b[i]), top1 = Math.max(a[i - 1], b[i - 1]), bot0 = Math.min(a[i], b[i]), bot1 = Math.min(a[i - 1], b[i - 1]);
      return close[i] > top0 && close[i - 1] <= top1 ? 1 : close[i] < bot0 && close[i - 1] >= bot1 ? -1 : 0;
    }
    case "divergence": return 0;
  }
}

/** Template state at bar i (+1 bullish side, −1 bearish side, 0 neutral / unknown), used for higher-timeframe confirmation. */
function state(t: SignalTemplate, s: Outs, close: number[], i: number): number {
  const sign = (x: number) => (fin(x) ? Math.sign(x) : 0);
  switch (t.kind) {
    case "price-cross": return sign(close[i] - s[t.line][i]);
    case "line-cross": case "cloud-break": return sign(s[t.a][i] - s[t.b][i]);
    case "zero-cross": return sign(s[t.a][i] - (t.level ?? 0));
    case "self-ma-cross": return sign(s[t.a][i] - s.__ma[i]);
    case "fast-slow": return sign(s.__fast[i] - s.__slow[i]);
    case "side-flip": return fin(s[t.up][i]) ? 1 : fin(s[t.down][i]) ? -1 : 0;
    case "dir-flip": return sign(s[t.dir][i]);
    case "hist-turn": return sign(s[t.a][i]);
    default: return 0;
  }
}

/** Bars before the signal bar that a template compares against (the signal bar itself is always required). */
const DEPTH: Partial<Record<SignalTemplate["kind"], number>> = { "hist-turn": 2, "band-breakout": 2, divergence: 0 };

/** Divergence signals by the bar that confirms the second swing. */
function divergences(t: Extract<SignalTemplate, { kind: "divergence" }>, s: Outs, bars: readonly Bar[]): Map<number, number> {
  const out = new Map<number, number>();
  const ob = bars as unknown as OBar[];
  const ps = pivots(ob, bars.length - 1, t.pivot);
  const a = s[t.a];
  for (const kind of ["low", "high"] as const) {
    const list = ps.filter((p) => p.kind === kind);
    for (let k = 1; k < list.length; k++) {
      const p1 = list[k - 1], p2 = list[k];
      if (p2.i - p1.i > t.maxGap || !fin(a[p1.i]) || !fin(a[p2.i]) || !fin(p1.price) || !fin(p2.price)) continue;
      if (kind === "low" && p2.price < p1.price && a[p2.i] > a[p1.i]) out.set(p2.confirmedAt, 1);
      if (kind === "high" && p2.price > p1.price && a[p2.i] < a[p1.i]) out.set(p2.confirmedAt, -1);
    }
  }
  return out;
}

/** Evaluates one rule over the bars. */
export function evaluateSignals(rule: SignalRule, bars: readonly Bar[], o: SignalOptions = {}): Result<SignalRun> {
  const n = bars.length;
  const completed = Math.max(0, Math.min(n, o.completed ?? n));
  const def = CHART_INDICATOR_BY_ID[rule.indicator];
  if (!def) return unavailable(["indicator"], "engine", `Unknown indicator ${rule.indicator}`);
  if (rule.timeframes === "intraday" && !o.intraday) return unavailable(["intraday-bars"], "data", `${rule.name} needs intraday bars`);
  const wantsVolume = needsVolume(rule.indicator) || !!rule.filters?.volume || readsVolumeSource(rule.indicator, { ...(rule.params ?? {}), ...(o.params ?? {}) });
  if (wantsVolume && !bars.some((b) => fin(b.v) && b.v > 0)) return unavailable(["volume"], "data", `${rule.name} needs volume, which this series does not have`);
  if (n < 3) return ok({ signals: [], stale: false, firstValidIndex: null, completed });

  const intraday = !!o.intraday;
  const s = seriesFor(rule, bars, o.params ?? {}, intraday);
  const close = bars.map((b) => b.c);
  const inputs = templateInputs(rule.template);
  for (const k of inputs) if (!s[k]) return unavailable(["output"], "engine", `${rule.indicator} has no output ${k}`);

  // Filters (all causal).
  const f = rule.filters ?? {};
  const trend = f.trendEma ? compute("ema", bars, { length: f.trendEma }, intraday).ema : null;
  const volMa = f.volume ? compute("sma", bars.map((b) => ({ ...b, c: b.v })), { length: f.volume.length }, intraday).sma : null;
  const gate = f.gate ? s[f.gate.output] : null;
  let htfState: ((i: number) => number) | null = null;
  if (f.mtf) {
    // Completed higher-timeframe bars only; bar j of the higher timeframe is known from its last chart bar.
    const r = resample(bars as unknown as OBar[], Math.max(0, completed - 1), f.mtf.factor);
    const hb = r.bars.map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? 0 }));
    const hs = seriesFor(rule, hb, o.params ?? {}, intraday), hc = hb.map((b) => b.c);
    const ends = r.map.map((m) => m.end);
    htfState = (i) => {
      let j = -1;
      for (let lo = 0, hi = ends.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (ends[m] <= i) { j = m; lo = m + 1; } else hi = m - 1; }
      return j < 0 ? NaN : state(rule.template, hs, hc, j);
    };
  }
  const div = rule.template.kind === "divergence" ? divergences(rule.template, s, bars) : null;

  const barSec = o.barSeconds ?? null;
  const lastClose = completed > 0 && barSec ? bars[completed - 1].t + barSec : null;
  const stale = !!(o.now && barSec && lastClose !== null && o.now - lastClose > (o.staleAfterBars ?? 5) * barSec);
  const end = o.includeDeveloping && !stale ? n : completed;

  const out: Signal[] = [];
  let firstValid: number | null = null, lastDir = 0, lastIdx = -Infinity;
  const undecided: number[] = [];
  const pending = (i: number) => { if (firstValid !== null && i < completed) undecided.push(i); };
  const cooldown = Math.max(0, o.cooldownBars ?? 0), dedupe = o.suppressDuplicates ?? true;
  // A candle with a missing price never carries a signal, even when an indicator carried its last value across it.
  // Volume rules also need the volume of those candles: a VWAP or OBV can stay finite across a missing volume.
  const validBar = (k: number) => k >= 0 && fin(bars[k].o) && fin(bars[k].h) && fin(bars[k].l) && fin(bars[k].c) && (!wantsVolume || fin(bars[k].v));
  const depth = DEPTH[rule.template.kind] ?? 1;
  for (let i = 1; i < end; i++) {
    let valid = true;
    for (let k = 0; k <= depth && valid; k++) valid = validBar(i - k);
    if (!valid) { pending(i); continue; }
    const v = div ? (div.get(i) ?? (inputs.every((k) => fin(s[k][i])) ? 0 : NaN)) : fire(rule.template, s, close, i, o.levels);
    if (!fin(v)) { pending(i); continue; }
    if (firstValid === null) firstValid = i;
    if (v === 0) continue;
    const passed: string[] = [];
    // A filter that fails rejects the signal; a filter without evidence yet leaves the bar undecided.
    if (trend) { if (!fin(trend[i])) { pending(i); continue; } if (v > 0 ? close[i] <= trend[i] : close[i] >= trend[i]) continue; passed.push(`trend EMA(${f.trendEma})`); }
    if (volMa && f.volume) { if (!fin(volMa[i]) || !fin(bars[i].v)) { pending(i); continue; } if (bars[i].v < f.volume.mult * volMa[i]) continue; passed.push(`volume ≥ ${f.volume.mult}× SMA(${f.volume.length})`); }
    if (gate && f.gate) { if (!fin(gate[i])) { pending(i); continue; } if (gate[i] < f.gate.min) continue; passed.push(`${f.gate.output} ≥ ${f.gate.min}`); }
    if (htfState && f.mtf) { const h = htfState(i); if (!fin(h)) { pending(i); continue; } if (h !== v) continue; passed.push(`higher timeframe (${f.mtf.factor}× bars) agrees`); }
    const developing = i >= completed;
    // Developing candidates are checked against confirmed history too, so a bar's signal does not depend on whether
    // the bar is still forming; only confirmed signals update that history.
    if (dedupe && v === lastDir) continue;
    if (i - lastIdx <= cooldown) continue;
    const values: Signal["values"] = {};
    for (const k of inputs) values[k] = { current: s[k][i], previous: s[k][i - 1] };
    out.push({
      ruleId: rule.id, indicator: rule.indicator, direction: v > 0 ? "bullish" : "bearish", index: i, time: bars[i].t,
      availableAt: barSec ? bars[i].t + barSec : (bars[i + 1]?.t ?? null), referencePrice: close[i],
      status: developing ? "developing" : "confirmed", values, filters: passed,
    });
    if (!developing) { lastDir = v; lastIdx = i; }
  }
  return ok({ signals: out, stale, firstValidIndex: firstValid, completed, undecided });
}
