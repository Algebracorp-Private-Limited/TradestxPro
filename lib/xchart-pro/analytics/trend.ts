/**
 * Automatic and intelligent trend tools (B.04, tools 11–30). Pure and causal: every generator reads only
 * bars[0..asOf], confirms pivots k bars after they occur, and records the bar at which each object became
 * knowable. Data-dependent tools return an explicit `unavailable` result instead of fabricating confirmation.
 * Methodology: docs/project/XCHART_TRENDLINE_METHODOLOGY.md.
 */
import { rsi } from "../../ta/indicators.ts";
import { ok, unavailable, validateProvenance, type Provenance, type Result, type Unavailable } from "../contracts/provenance.ts";
import type { LifecycleEvent } from "../contracts/overlay.ts";
import { SEMANTIC_COLORS, MODULE_COLORS } from "../tokens.ts";
import {
  atrAt, atrSeries, autoLabel, autoLine, autoZone, checkAsOf, ev, lineAt, overlay, pivots, slopeOf, wls,
  type AutoResult, type Line, type OBar, type Pivot, type Side,
} from "./core.ts";

export type TrendOpts = { k?: number; tolAtr?: number; confirmBars?: number; lookback?: number };
const D = { k: 3, tolAtr: 0.25, confirmBars: 1, lookback: 300 };
const colorOf = (side: Side) => (side === "support" ? SEMANTIC_COLORS.bullish : SEMANTIC_COLORS.bearish);
const pivKind = (side: Side) => (side === "support" ? "low" : "high");

// ---------------------------------------------------------------- line lifecycle
export type LineLife = { touches: number[]; breakAt: number | null; retestAt: number | null; failAt: number | null; events: LifecycleEvent[] };

/**
 * Walks bars after a line's confirmation (≤ asOf). Touch: the bar reaches the line within tolerance and closes on
 * the line's side. Break: `confirmBars` consecutive closes beyond the line by more than the tolerance. Retest
 * (after a break): the bar comes back within tolerance and closes on the break side. Failure: after a break, a
 * close back on the original side beyond tolerance.
 */
export function lineLifecycle(bars: readonly OBar[], L: Line, side: Side, from: number, asOf: number, tol: number, confirmBars = 1): LineLife {
  const s = side === "support" ? 1 : -1; // +1: price normally above the line
  const touches: number[] = [];
  let breakAt: number | null = null, retestAt: number | null = null, failAt: number | null = null, run = 0;
  const events: LifecycleEvent[] = [];
  for (let i = from + 1; i <= asOf; i++) {
    const y = lineAt(L, i), b = bars[i];
    const beyond = s * (b.c - y) < -tol; // closed through the line
    if (breakAt === null) {
      run = beyond ? run + 1 : 0;
      if (run >= confirmBars) {
        breakAt = i;
        events.push(ev(bars, "INVALIDATED", i, `${confirmBars} close(s) ${side === "support" ? "below" : "above"} the line by more than the tolerance`));
        continue;
      }
      const reach = side === "support" ? b.l - y <= tol : y - b.h <= tol;
      if (reach && !beyond && s * (b.c - y) >= -tol) {
        touches.push(i);
        events.push(ev(bars, "TESTED", i, "touched the line and held"));
      }
    } else if (failAt === null) {
      const back = s * (b.c - y) > tol;
      if (back) failAt = i;
      else if (retestAt === null && Math.abs((side === "support" ? b.h : b.l) - y) <= tol) retestAt = i;
    }
  }
  return { touches, breakAt, retestAt, failAt, events };
}

/** Whether any close between i1 and i2 (inclusive) violates the line by more than tol. */
function violated(bars: readonly OBar[], L: Line, side: Side, i1: number, i2: number, tol: number) {
  for (let i = i1; i <= i2; i++) {
    const d = bars[i].c - lineAt(L, i);
    if (side === "support" ? d < -tol : d > tol) return true;
  }
  return false;
}

type Found = { L: Line; a: Pivot; b: Pivot; touches: Pivot[]; tol: number; atr: number };

/** Latest valid line through two confirmed same-kind pivots (no close violation between them). */
function findSwingLine(bars: readonly OBar[], asOf: number, side: Side, o: TrendOpts): Found | null {
  const k = o.k ?? D.k, from = Math.max(0, asOf - (o.lookback ?? D.lookback));
  const atr = atrAt(bars, asOf), tol = (o.tolAtr ?? D.tolAtr) * atr;
  const ps = pivots(bars, asOf, k, from).filter((p) => p.kind === pivKind(side));
  for (let j = ps.length - 1; j >= 1; j--) {
    for (let i = j - 1; i >= Math.max(0, j - 5); i--) {
      const a = ps[i], b = ps[j];
      const L = { i1: a.i, p1: a.price, i2: b.i, p2: b.price };
      if (!violated(bars, L, side, a.i, b.i, tol)) return { L, a, b, touches: [a, b], tol, atr };
    }
  }
  return null;
}

/** Line with the most pivot touches (≥ minTouches) and no close violation from first to last touch. */
function findMultiTouch(bars: readonly OBar[], asOf: number, side: Side, o: TrendOpts & { minTouches?: number; maxPivots?: number }): Found | null {
  const k = o.k ?? D.k, from = Math.max(0, asOf - (o.lookback ?? D.lookback));
  const atr = atrAt(bars, asOf), tol = (o.tolAtr ?? D.tolAtr) * atr;
  const ps = pivots(bars, asOf, k, from).filter((p) => p.kind === pivKind(side)).slice(-(o.maxPivots ?? 40));
  let best: Found | null = null;
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const L = { i1: ps[i].i, p1: ps[i].price, i2: ps[j].i, p2: ps[j].price };
    const t = ps.filter((p) => Math.abs(p.price - lineAt(L, p.i)) <= tol);
    if (t.length < (o.minTouches ?? 3)) continue;
    const first = t[0].i, last = t[t.length - 1].i;
    if (violated(bars, L, side, first, last, tol)) continue;
    const score = t.length * 1e6 + last; // most touches, then most recent
    const bestScore = best ? best.touches.length * 1e6 + best.touches[best.touches.length - 1].i : -1;
    if (score > bestScore) best = { L, a: t[0], b: t[t.length - 1], touches: t, tol, atr };
  }
  return best;
}

function lineResult(bars: readonly OBar[], asOf: number, side: Side, f: Found, id: string, module: string, name: string, methodology: string, o: TrendOpts, extra: AutoResult["drawings"] = [], stats: AutoResult["stats"] = {}): AutoResult {
  const confirmIdx = Math.max(...f.touches.map((t) => t.confirmedAt));
  const life = lineLifecycle(bars, f.L, side, confirmIdx, asOf, f.tol, o.confirmBars ?? D.confirmBars);
  const end = life.breakAt ?? asOf;
  const line = autoLine("trendline", bars, f.L.i1, f.L.p1, f.L.i2, f.L.p2, colorOf(side), `Auto · ${name}`, life.breakAt === null);
  return {
    drawings: [line, ...extra],
    overlay: overlay({
      id, module, bars, asOf, formation: f.a.i, confirmation: confirmIdx, drawings: [line, ...extra], methodology,
      evidence: [...f.touches.map((t) => ({ label: `pivot ${t.kind}`, value: t.price, time: bars[t.i].t })), { label: "tolerance", value: +f.tol.toFixed(6) }],
      invalidation: { rule: `${o.confirmBars ?? 1} close(s) ${side === "support" ? "below" : "above"} the line by more than ${o.tolAtr ?? D.tolAtr}×ATR`, price: +lineAt(f.L, end).toFixed(6), time: bars[end].t },
      lifecycle: [ev(bars, "FORMING", f.a.i, "first pivot"), ev(bars, "CONFIRMED", confirmIdx, `${f.touches.length} pivots confirmed (k bars after the last pivot)`), ...life.events],
    }),
    stats: { side, touches: f.touches.length + life.touches.length, slopePerBar: +slopeOf(f.L).toFixed(6), priceAtAsOf: +lineAt(f.L, asOf).toFixed(6), broken: life.breakAt !== null, tolerance: +f.tol.toFixed(6), ...stats },
  };
}

const notFound = (what: string) => unavailable(["pattern"], "none", `No ${what} satisfies the rules in the available history`);

// ---------------------------------------------------------------- 11 automatic swing trendline
export function autoSwingTrendline(bars: readonly OBar[], asOf: number, side: Side, o: TrendOpts = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const f = findSwingLine(bars, asOf, side, o);
  if (!f) return notFound(`${side} swing trendline`);
  return ok(lineResult(bars, asOf, side, f, `swing-${side}-${bars[asOf].t}`, "XDraw", `swing ${side}`, `Latest two confirmed swing ${pivKind(side)}s (k=${o.k ?? D.k}) with no close beyond the line between them`, o));
}

// ---------------------------------------------------------------- 16 multi-touch trendline
export function multiTouchTrendline(bars: readonly OBar[], asOf: number, side: Side, o: TrendOpts & { minTouches?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const f = findMultiTouch(bars, asOf, side, o);
  if (!f) return notFound(`${side} line with ${o.minTouches ?? 3}+ touches`);
  return ok(lineResult(bars, asOf, side, f, `multi-${side}-${bars[asOf].t}`, "XDraw", `${f.touches.length}-touch ${side}`, `Pivot pair maximising the number of pivots within ${o.tolAtr ?? D.tolAtr}×ATR of the line, no close violation between first and last touch`, o));
}

// ---------------------------------------------------------------- 17 breakout trendline
export function breakoutTrendline(bars: readonly OBar[], asOf: number, side: Side, o: TrendOpts & { minTouches?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const f = findMultiTouch(bars, asOf, side, { minTouches: 2, ...o }) ?? findSwingLine(bars, asOf, side, o);
  if (!f) return notFound(`${side} line`);
  const confirmIdx = Math.max(...f.touches.map((t) => t.confirmedAt));
  const life = lineLifecycle(bars, f.L, side, confirmIdx, asOf, f.tol, o.confirmBars ?? 2);
  const dir = side === "resistance" ? "breakout" : "breakdown";
  const line = autoLine("trendline", bars, f.L.i1, f.L.p1, f.L.i2, f.L.p2, MODULE_COLORS.XDraw, `Auto · ${side} (${dir} watch)`, true);
  const drawings = [line];
  const lifecycle: LifecycleEvent[] = [ev(bars, "FORMING", confirmIdx, `${side} line confirmed; waiting for a ${dir}`)];
  if (life.breakAt !== null) {
    drawings.push(autoLabel(bars, life.breakAt, bars[life.breakAt].c, MODULE_COLORS.XDraw, `${dir === "breakout" ? "▲" : "▼"} ${dir}`));
    lifecycle.push(ev(bars, "CONFIRMED", life.breakAt, `${o.confirmBars ?? 2} consecutive closes beyond the line by > tolerance`));
    if (life.retestAt !== null && (life.failAt === null || life.retestAt < life.failAt)) lifecycle.push(ev(bars, "TESTED", life.retestAt, "retest of the broken line held"));
    if (life.failAt !== null) lifecycle.push(ev(bars, "INVALIDATED", life.failAt, `close back ${side === "resistance" ? "below" : "above"} the line: failed ${dir}`));
  }
  return ok({
    drawings,
    overlay: overlay({
      id: `breakout-${side}-${bars[asOf].t}`, module: "XDraw", bars, asOf, formation: confirmIdx, confirmation: life.breakAt, drawings,
      methodology: `Multi-touch (or swing) ${side} line; ${dir} = ${o.confirmBars ?? 2} consecutive closes beyond it by more than ${o.tolAtr ?? D.tolAtr}×ATR; retest = return within tolerance closing on the break side; failure = close back beyond tolerance`,
      evidence: f.touches.map((t) => ({ label: `pivot ${t.kind}`, value: t.price, time: bars[t.i].t })),
      invalidation: { rule: `close back ${side === "resistance" ? "below" : "above"} the line by more than tolerance` }, lifecycle,
    }),
    stats: { side, state: life.breakAt === null ? "watching" : life.failAt !== null ? "failed" : life.retestAt !== null ? "retested" : "broken", breakTime: life.breakAt === null ? null : bars[life.breakAt].t },
  });
}

// ---------------------------------------------------------------- 18 ATR-adjusted trendline
export function atrAdjustedTrendline(bars: readonly OBar[], asOf: number, side: Side, o: TrendOpts & { bandAtr?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const f = findSwingLine(bars, asOf, side, o);
  if (!f) return notFound(`${side} swing trendline`);
  const m = o.bandAtr ?? 1, w = m * f.atr;
  const band = (sgn: number) => autoLine("trendline", bars, f.L.i1, f.L.p1 + sgn * w, f.L.i2, f.L.p2 + sgn * w, colorOf(side), `Auto · ${sgn > 0 ? "+" : "−"}${m}×ATR`, true);
  const g = { ...f, tol: w }; // breaks must exceed the volatility band
  const r = lineResult(bars, asOf, side, g, `atr-${side}-${bars[asOf].t}`, "XDraw", `ATR-adjusted ${side}`, `Swing line with a ±${m}×ATR(14) band; touches and breaks are measured against the band, so the threshold scales with volatility`, o, [band(1), band(-1)], { atr: +f.atr.toFixed(6), band: +w.toFixed(6) });
  r.drawings.slice(1).forEach((d) => (d.style = { ...d.style, lineStyle: "dotted", lineWidth: 1 }));
  return ok(r);
}

// ---------------------------------------------------------------- 19 multi-timeframe trendline
/** Groups `factor` consecutive bars into completed higher-timeframe bars (the forming group at asOf is excluded). */
export function resample(bars: readonly OBar[], asOf: number, factor: number): { bars: OBar[]; map: { start: number; end: number; hiIdx: number; loIdx: number }[] } {
  const out: OBar[] = [], map: { start: number; end: number; hiIdx: number; loIdx: number }[] = [];
  for (let s = 0; s + factor - 1 <= asOf; s += factor) {
    const e = s + factor - 1;
    let h = -Infinity, l = Infinity, hiIdx = s, loIdx = s, v = 0;
    for (let i = s; i <= e; i++) {
      if (bars[i].h > h) { h = bars[i].h; hiIdx = i; }
      if (bars[i].l < l) { l = bars[i].l; loIdx = i; }
      v += bars[i].v ?? 0;
    }
    out.push({ t: bars[s].t, o: bars[s].o, h, l, c: bars[e].c, v });
    map.push({ start: s, end: e, hiIdx, loIdx });
  }
  return { bars: out, map };
}

export function mtfTrendline(bars: readonly OBar[], asOf: number, side: Side, o: TrendOpts & { factor?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const factor = o.factor ?? 5;
  if (!Number.isInteger(factor) || factor < 2) throw new RangeError("factor must be an integer ≥ 2");
  const htf = resample(bars, asOf, factor);
  if (htf.bars.length < 12) return unavailable(["history"], "none", `Need at least 12 completed ${factor}× bars`);
  const f = findSwingLine(htf.bars, htf.bars.length - 1, side, { k: 2, ...o });
  if (!f) return notFound(`${side} trendline on the ${factor}× timeframe`);
  const idx = (p: Pivot) => (p.kind === "high" ? htf.map[p.i].hiIdx : htf.map[p.i].loIdx);
  const ia = idx(f.a), ib = idx(f.b);
  const L: Line = { i1: ia, p1: f.a.price, i2: ib, p2: f.b.price };
  // Knowable only when the HTF bar that confirmed the second pivot has closed.
  const confirmIdx = htf.map[f.b.confirmedAt].end;
  const tol = (o.tolAtr ?? D.tolAtr) * atrAt(bars, asOf);
  const life = lineLifecycle(bars, L, side, confirmIdx, asOf, tol, o.confirmBars ?? 1);
  const line = autoLine("trendline", bars, ia, f.a.price, ib, f.b.price, colorOf(side), `Auto · ${factor}× TF ${side}`, life.breakAt === null);
  line.style = { ...line.style, lineWidth: 2.5 };
  return ok({
    drawings: [line],
    overlay: overlay({
      id: `mtf-${side}-${factor}-${bars[asOf].t}`, module: "XFrame", bars, asOf, formation: ia, confirmation: confirmIdx, drawings: [line],
      methodology: `Swing ${side} (k=2) on completed ${factor}-bar groups; anchors mapped to the chart bar holding each group's extreme; confirmed when the confirming group closed`,
      evidence: [{ label: "htf pivot 1", value: f.a.price, time: bars[ia].t }, { label: "htf pivot 2", value: f.b.price, time: bars[ib].t }],
      invalidation: { rule: "close beyond the line by tolerance" }, lifecycle: [ev(bars, "FORMING", ia, "HTF pivot"), ev(bars, "CONFIRMED", confirmIdx, "HTF group closed"), ...life.events],
    }),
    stats: { side, factor, htfBars: htf.bars.length, broken: life.breakAt !== null, priceAtAsOf: +lineAt(L, asOf).toFixed(6) },
  });
}

// ---------------------------------------------------------------- regression family (20, 23, 25, 26)
type Fit = NonNullable<ReturnType<typeof wls>>;
function fitResult(bars: readonly OBar[], asOf: number, start: number, fit: Fit, id: string, module: string, text: string, methodology: string, color: string, stats: AutoResult["stats"], strength: number | null = null): AutoResult {
  const y = (i: number) => fit.intercept + fit.slope * i;
  const line = autoLine("trendline", bars, start, y(start), asOf, y(asOf), color, text, false);
  return {
    drawings: [line],
    overlay: overlay({
      id, module, bars, asOf, formation: start, confirmation: asOf, drawings: [line], methodology, strength,
      evidence: [{ label: "slope per bar", value: +fit.slope.toFixed(6) }, { label: "R²", value: +fit.r2.toFixed(4) }, { label: "points", value: fit.n }],
      invalidation: { rule: "recomputed on every new bar (a fit, not a fixed line)" }, lifecycle: [ev(bars, "CONFIRMED", asOf, "fit over completed bars")],
    }),
    stats: { slopePerBar: +fit.slope.toFixed(6), intercept: +fit.intercept.toFixed(6), r2: +fit.r2.toFixed(4), tStat: +fit.tStat.toFixed(3), n: fit.n, ...stats },
  };
}
const windowOf = (asOf: number, w: number) => Math.max(0, asOf - w + 1);

/** 23. Ordinary least-squares line of closes over the last `window` bars (the regression channel's centre line). */
export function regressionTrendline(bars: readonly OBar[], asOf: number, o: { window?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const s = windowOf(asOf, o.window ?? 100);
  const xs: number[] = [], ys: number[] = [];
  for (let i = s; i <= asOf; i++) { xs.push(i); ys.push(bars[i].c); }
  const fit = wls(xs, ys);
  if (!fit) return unavailable(["history"], "none", "Need at least 2 bars");
  return ok(fitResult(bars, asOf, s, fit, `reg-${bars[asOf].t}`, "XDraw", "Auto · regression", "OLS of close on bar index over the window", MODULE_COLORS.XDraw, {}));
}

/** 20. Volume-weighted least squares of typical price; weights are bar volumes. */
export function volumeWeightedTrendline(bars: readonly OBar[], asOf: number, o: { window?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const s = windowOf(asOf, o.window ?? 50);
  const xs: number[] = [], ys: number[] = [], ws: number[] = [];
  let withVol = 0;
  for (let i = s; i <= asOf; i++) {
    const v = bars[i].v ?? 0;
    if (v > 0) withVol++;
    xs.push(i); ys.push((bars[i].h + bars[i].l + bars[i].c) / 3); ws.push(Math.max(0, v));
  }
  if (withVol < Math.max(3, 0.8 * xs.length)) return unavailable(["volume"], "data", "Volume is missing on more than 20% of the window (index or derived series); a volume-weighted fit would be misleading");
  const fit = wls(xs, ys, ws);
  if (!fit) return unavailable(["volume"], "data", "Volume weights are degenerate");
  return ok(fitResult(bars, asOf, s, fit, `vwtl-${bars[asOf].t}`, "XVolume", "Auto · volume-weighted", "WLS of typical price (H+L+C)/3 on bar index with bar volume as weights; standard errors are approximate", MODULE_COLORS.XVolume, { weighting: "volume" }));
}

/** 25. Adaptive line: exponentially weighted LS whose half-life shortens as Kaufman's efficiency ratio rises. */
export function adaptiveTrendline(bars: readonly OBar[], asOf: number, o: { window?: number; erLength?: number; minHalfLife?: number; maxHalfLife?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const n = o.erLength ?? 20, lo = o.minHalfLife ?? 5, hi = o.maxHalfLife ?? 50;
  if (asOf < n) return unavailable(["history"], "none", `Need ${n + 1} bars for the efficiency ratio`);
  let path = 0;
  for (let i = asOf - n + 1; i <= asOf; i++) path += Math.abs(bars[i].c - bars[i - 1].c);
  const er = path > 0 ? Math.abs(bars[asOf].c - bars[asOf - n].c) / path : 0;
  const hl = hi - er * (hi - lo);
  const s = windowOf(asOf, o.window ?? Math.ceil(hl * 4));
  const xs: number[] = [], ys: number[] = [], ws: number[] = [];
  for (let i = s; i <= asOf; i++) { xs.push(i); ys.push(bars[i].c); ws.push(Math.pow(0.5, (asOf - i) / hl)); }
  const fit = wls(xs, ys, ws);
  if (!fit) return unavailable(["history"], "none", "Not enough bars");
  return ok(fitResult(bars, asOf, s, fit, `adapt-${bars[asOf].t}`, "XDraw", `Auto · adaptive (half-life ${hl.toFixed(1)})`, `Exponentially weighted LS of close; half-life = ${hi} − ER×(${hi}−${lo}) bars, ER = |Δclose over ${n}| / Σ|Δclose|`, MODULE_COLORS.XDraw, { efficiencyRatio: +er.toFixed(4), halfLife: +hl.toFixed(2) }));
}

/** 26. Trend strength: R² of log-close on time (×100, a goodness-of-fit score, not a probability), slope t-stat and %/bar. */
export function trendStrength(bars: readonly OBar[], asOf: number, o: { window?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const s = windowOf(asOf, o.window ?? 50);
  const xs: number[] = [], ys: number[] = [];
  for (let i = s; i <= asOf; i++) if (bars[i].c > 0) { xs.push(i); ys.push(Math.log(bars[i].c)); }
  const fit = wls(xs, ys);
  if (!fit || xs.length < 10) return unavailable(["history"], "none", "Need at least 10 positive closes");
  const score = Math.round(100 * fit.r2);
  const pctPerBar = (Math.exp(fit.slope) - 1) * 100;
  const dir = Math.abs(fit.tStat) < 2 ? "no significant trend" : fit.slope > 0 ? "uptrend" : "downtrend";
  const y = (i: number) => Math.exp(fit.intercept + fit.slope * i);
  const color = dir === "uptrend" ? SEMANTIC_COLORS.bullish : dir === "downtrend" ? SEMANTIC_COLORS.bearish : SEMANTIC_COLORS.unavailable;
  const line = autoLine("trendline", bars, s, y(s), asOf, y(asOf), color, `Trend strength ${score}/100 · ${dir}`, false);
  const lbl = autoLabel(bars, asOf, y(asOf), color, `Strength ${score} (R²) · t=${fit.tStat.toFixed(1)} · ${pctPerBar >= 0 ? "+" : ""}${pctPerBar.toFixed(3)}%/bar`);
  return ok({
    drawings: [line, lbl],
    overlay: overlay({
      id: `strength-${bars[asOf].t}`, module: "XDraw", bars, asOf, formation: s, confirmation: asOf, drawings: [line, lbl], strength: score,
      methodology: "Score = 100×R² of an OLS fit of log(close) on bar index (share of log-price variance explained by a straight trend). Direction requires |t| ≥ 2 for the slope.",
      evidence: [{ label: "R²", value: +fit.r2.toFixed(4) }, { label: "slope t-stat", value: +fit.tStat.toFixed(3) }, { label: "% per bar", value: +pctPerBar.toFixed(4) }],
      invalidation: { rule: "recomputed each bar" }, lifecycle: [ev(bars, "CONFIRMED", asOf, "fit")],
    }),
    stats: { score, direction: dir, r2: +fit.r2.toFixed(4), tStat: +fit.tStat.toFixed(3), pctPerBar: +pctPerBar.toFixed(4) },
  });
}

/** 27. Trend exhaustion: stretch from the regression line (σ of residuals), consecutive-momentum count and RSI divergence. */
export function trendExhaustion(bars: readonly OBar[], asOf: number, o: { window?: number; stretch?: number; runLength?: number; k?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const s = windowOf(asOf, o.window ?? 50);
  const xs: number[] = [], ys: number[] = [];
  for (let i = s; i <= asOf; i++) { xs.push(i); ys.push(bars[i].c); }
  const fit = wls(xs, ys);
  if (!fit || xs.length < 20) return unavailable(["history"], "none", "Need at least 20 bars");
  const z = (bars[asOf].c - (fit.intercept + fit.slope * asOf)) / (fit.sigma || Infinity);
  let up = 0, dn = 0;
  for (let i = asOf; i >= 4 && bars[i].c > bars[i - 4].c; i--) up++;
  for (let i = asOf; i >= 4 && bars[i].c < bars[i - 4].c; i--) dn++;
  const r = rsi(bars.slice(0, asOf + 1).map((b) => b.c), 14);
  const ps = pivots(bars, asOf, o.k ?? 3, s);
  const hs = ps.filter((p) => p.kind === "high").slice(-2), ls = ps.filter((p) => p.kind === "low").slice(-2);
  const bearDiv = hs.length === 2 && hs[1].price > hs[0].price && r[hs[1].i] < r[hs[0].i];
  const bullDiv = ls.length === 2 && ls[1].price < ls[0].price && r[ls[1].i] > r[ls[0].i];
  const stretch = o.stretch ?? 2, runLen = o.runLength ?? 9;
  const signals: { label: string; value: number | string; time?: number }[] = [];
  if (z >= stretch) signals.push({ label: "stretched above trend (σ)", value: +z.toFixed(2), time: bars[asOf].t });
  if (z <= -stretch) signals.push({ label: "stretched below trend (σ)", value: +z.toFixed(2), time: bars[asOf].t });
  if (up >= runLen) signals.push({ label: "consecutive closes above close 4 bars earlier", value: up, time: bars[asOf].t });
  if (dn >= runLen) signals.push({ label: "consecutive closes below close 4 bars earlier", value: dn, time: bars[asOf].t });
  if (bearDiv) signals.push({ label: "bearish RSI divergence (higher high, lower RSI)", value: +r[hs[1].i].toFixed(1), time: bars[hs[1].i].t });
  if (bullDiv) signals.push({ label: "bullish RSI divergence (lower low, higher RSI)", value: +r[ls[1].i].toFixed(1), time: bars[ls[1].i].t });
  const side = z > 0 || up > dn ? "up" : "down";
  const color = MODULE_COLORS.XReversal;
  const drawings = signals.length ? [autoLabel(bars, asOf, side === "up" ? bars[asOf].h : bars[asOf].l, color, `Exhaustion ${signals.length}/3 · ${signals.map((x) => x.label.split(" (")[0]).join(", ")}`)] : [];
  const kinds = new Set(signals.map((x) => (x.label.startsWith("stretched") ? "stretch" : x.label.startsWith("consecutive") ? "run" : "divergence")));
  return ok({
    drawings,
    overlay: overlay({
      id: `exhaust-${bars[asOf].t}`, module: "XReversal", bars, asOf, formation: s, confirmation: signals.length ? asOf : null, drawings, strength: null,
      methodology: `Counts independent exhaustion signals (0–3): |close − OLS fit| ≥ ${stretch}σ of residuals; ≥ ${runLen} consecutive closes beyond the close 4 bars earlier; RSI(14) divergence between the last two confirmed pivots. A count, not a probability or a reversal forecast.`,
      evidence: signals.length ? signals : [{ label: "no exhaustion signal", value: 0 }], invalidation: { rule: "recomputed each bar" },
      lifecycle: [ev(bars, signals.length ? "CONFIRMED" : "FORMING", asOf, signals.length ? `${kinds.size} signal type(s)` : "no signal")],
    }),
    stats: { signals: kinds.size, zScore: +z.toFixed(3), upRun: up, downRun: dn, bearishDivergence: bearDiv, bullishDivergence: bullDiv },
  });
}

// ---------------------------------------------------------------- 24 quantile trendline (exact)
/**
 * Exact linear quantile regression y ≈ a + b·x minimising Σ ρτ(residual). An optimal solution interpolates at
 * least two observations; for each candidate pivot point the optimal slope is a weighted quantile of the pairwise
 * slopes (the objective is convex piecewise-linear in the slope), giving O(n² log n).
 */
export function quantileLine(xs: readonly number[], ys: readonly number[], tau: number): { slope: number; intercept: number; loss: number } | null {
  const n = xs.length;
  if (n < 2 || !(tau > 0 && tau < 1)) return null;
  const loss = (a: number, b: number) => {
    let s = 0;
    for (let j = 0; j < n; j++) { const r = ys[j] - a - b * xs[j]; s += r >= 0 ? tau * r : (tau - 1) * r; }
    return s;
  };
  let best: { slope: number; intercept: number; loss: number } | null = null;
  for (let i = 0; i < n; i++) {
    // f'(b) = Σ_j w_j [ (1−τ_j)·1(s_j < b) − τ_j·1(s_j > b) ], with w_j = |d_j|, τ_j = τ (d_j>0) or 1−τ (d_j<0).
    const items: { s: number; w: number; t: number }[] = [];
    let base = 0; // derivative for b below every slope = −Σ w_j τ_j
    for (let j = 0; j < n; j++) {
      const d = xs[j] - xs[i];
      if (d === 0) continue;
      const t = d > 0 ? tau : 1 - tau;
      items.push({ s: (ys[j] - ys[i]) / d, w: Math.abs(d), t });
      base -= Math.abs(d) * t;
    }
    if (!items.length) continue;
    items.sort((a, b) => a.s - b.s);
    let g = base, b = items[items.length - 1].s;
    for (const it of items) {
      g += it.w; // passing s_j moves its term from −τ_j·w to +(1−τ_j)·w
      if (g >= 0) { b = it.s; break; }
    }
    const a = ys[i] - b * xs[i];
    const l = loss(a, b);
    if (!best || l < best.loss - 1e-12) best = { slope: b, intercept: a, loss: l };
  }
  return best;
}

export function quantileTrendline(bars: readonly OBar[], asOf: number, side: Side, o: { window?: number; tau?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const s = windowOf(asOf, Math.min(o.window ?? 100, 400));
  const tau = o.tau ?? (side === "support" ? 0.1 : 0.9);
  const xs: number[] = [], ys: number[] = [];
  for (let i = s; i <= asOf; i++) { xs.push(i); ys.push(side === "support" ? bars[i].l : bars[i].h); }
  const q = quantileLine(xs, ys, tau);
  if (!q) return unavailable(["history"], "none", "Need at least 2 bars");
  const below = ys.filter((y, j) => y < q.intercept + q.slope * xs[j] - 1e-9).length / ys.length;
  const fit = { slope: q.slope, intercept: q.intercept, r2: NaN, n: xs.length, sigma: NaN, seSlope: NaN, tStat: NaN };
  return ok(fitResult(bars, asOf, s, fit, `quant-${side}-${bars[asOf].t}`, "XDraw", `Auto · ${Math.round(tau * 100)}th percentile ${side}`, `Exact linear quantile regression (τ=${tau}) of ${side === "support" ? "lows" : "highs"} on bar index`, colorOf(side), { tau, shareBelow: +below.toFixed(4), loss: +q.loss.toFixed(6) }));
}

// ---------------------------------------------------------------- 12–15 zones
export type Zone = { lo: number; hi: number; first: number; confirmed: number; touches: number[]; role: Side | "contested"; state: "fresh" | "tested" | "invalidated"; invalidatedAt: number | null };

/** 12/13. Support and resistance zones: clusters of confirmed swing pivots within tolerance. */
export function srZones(bars: readonly OBar[], asOf: number, o: { k?: number; tolAtr?: number; minTouches?: number; lookback?: number; max?: number } = {}): Zone[] {
  checkAsOf(bars, asOf);
  const atr = atrAt(bars, asOf), tol = (o.tolAtr ?? 0.5) * atr;
  const ps = pivots(bars, asOf, o.k ?? 3, Math.max(0, asOf - (o.lookback ?? 300))).sort((a, b) => a.price - b.price);
  const clusters: Pivot[][] = [];
  for (const p of ps) {
    const c = clusters[clusters.length - 1];
    if (c && p.price - c[0].price <= 2 * tol) c.push(p);
    else clusters.push([p]);
  }
  const close = bars[asOf].c;
  const zones: Zone[] = [];
  for (const c of clusters) {
    if (c.length < (o.minTouches ?? 2)) continue;
    const byTime = [...c].sort((a, b) => a.i - b.i);
    let lo = Math.min(...c.map((p) => p.price)), hi = Math.max(...c.map((p) => p.price));
    if (hi - lo < 0.2 * atr) { const m = (hi + lo) / 2; lo = m - 0.1 * atr; hi = m + 0.1 * atr; }
    const confirmed = byTime[(o.minTouches ?? 2) - 1].confirmedAt;
    let invalidatedAt: number | null = null;
    const role: Zone["role"] = hi < close ? "support" : lo > close ? "resistance" : "contested";
    const later: number[] = [];
    for (let i = confirmed + 1; i <= asOf; i++) {
      const b = bars[i];
      if (b.l <= hi && b.h >= lo) later.push(i);
    }
    // A zone is invalidated once price has closed through it and stays on the other side (it then acts in the other role).
    if (role === "support") for (let i = confirmed + 1; i <= asOf; i++) if (bars[i].c < lo - tol) invalidatedAt = i;
    if (role === "resistance") for (let i = confirmed + 1; i <= asOf; i++) if (bars[i].c > hi + tol) invalidatedAt = i;
    zones.push({ lo, hi, first: byTime[0].i, confirmed, touches: byTime.map((p) => p.i), role, state: invalidatedAt !== null ? "invalidated" : later.length ? "tested" : "fresh", invalidatedAt });
  }
  return zones.sort((a, b) => Math.abs((a.lo + a.hi) / 2 - close) - Math.abs((b.lo + b.hi) / 2 - close)).slice(0, o.max ?? 6);
}

/** 14/15. Supply and demand zones: a tight base (1–baseMax bars, each range ≤ baseRangeAtr×ATR) left by an impulse bar (body ≥ impulseAtr×ATR). */
export function supplyDemandZones(bars: readonly OBar[], asOf: number, o: { baseMax?: number; baseRangeAtr?: number; impulseAtr?: number; lookback?: number; max?: number } = {}): (Zone & { kind: "supply" | "demand"; impulse: number })[] {
  checkAsOf(bars, asOf);
  const A = atrSeries(bars, asOf);
  const baseMax = o.baseMax ?? 5, br = o.baseRangeAtr ?? 0.6, im = o.impulseAtr ?? 1.5;
  const out: (Zone & { kind: "supply" | "demand"; impulse: number })[] = [];
  for (let x = Math.max(15, asOf - (o.lookback ?? 300)); x <= asOf; x++) {
    const a = A[x - 1];
    if (!(a > 0)) continue;
    const body = bars[x].c - bars[x].o;
    if (Math.abs(body) < im * a) continue;
    let j = x - 1;
    while (j >= x - baseMax && j >= 0 && bars[j].h - bars[j].l <= br * a) j--;
    const s = j + 1;
    if (s > x - 1) continue; // no base
    let lo = Infinity, hi = -Infinity;
    for (let i = s; i < x; i++) { lo = Math.min(lo, bars[i].l); hi = Math.max(hi, bars[i].h); }
    const kind = body > 0 ? "demand" : "supply";
    let state: Zone["state"] = "fresh", inv: number | null = null;
    const touches: number[] = [];
    for (let i = x + 1; i <= asOf; i++) {
      const b = bars[i];
      if (kind === "demand" ? b.c < lo : b.c > hi) { state = "invalidated"; inv = i; break; }
      if (kind === "demand" ? b.l <= hi : b.h >= lo) { state = "tested"; touches.push(i); }
    }
    out.push({ lo, hi, first: s, confirmed: x, touches, role: kind === "demand" ? "support" : "resistance", state, invalidatedAt: inv, kind, impulse: x });
  }
  const rank = (z: Zone) => (z.state === "invalidated" ? 2 : z.state === "tested" ? 1 : 0);
  return out.sort((a, b) => rank(a) - rank(b) || b.impulse - a.impulse).slice(0, o.max ?? 6);
}

function zoneResult(bars: readonly OBar[], asOf: number, zones: Zone[], label: (z: Zone) => string, color: (z: Zone) => string, id: string, module: string, methodology: string): Result<AutoResult> {
  if (!zones.length) return notFound("zone");
  const drawings = zones.map((z) => {
    const d = autoZone(bars, z.first, z.lo, z.hi, color(z), label(z), asOf);
    if (z.state === "invalidated") d.style = { ...d.style, fillOpacity: 0.05, lineStyle: "dotted" };
    return d;
  });
  const z0 = zones[0];
  const lifecycle: LifecycleEvent[] = [ev(bars, "FORMING", z0.first, "zone base"), ev(bars, "CONFIRMED", z0.confirmed, "zone confirmed")];
  if (z0.touches.some((t) => t > z0.confirmed)) lifecycle.push(ev(bars, "TESTED", z0.touches.find((t) => t > z0.confirmed)!, "price returned into the zone"));
  if (z0.invalidatedAt !== null) lifecycle.push(ev(bars, "INVALIDATED", z0.invalidatedAt, "close through the zone"));
  return ok({
    drawings,
    overlay: overlay({
      id, module, bars, asOf, formation: z0.first, confirmation: z0.confirmed, drawings, methodology,
      evidence: zones.map((z) => ({ label: `${label(z)} (${z.state})`, value: `${z.lo.toFixed(2)}–${z.hi.toFixed(2)}`, time: bars[z.confirmed].t })),
      invalidation: { rule: "close through the far edge of the zone" }, lifecycle,
    }),
    stats: { zones: zones.length, fresh: zones.filter((z) => z.state === "fresh").length, tested: zones.filter((z) => z.state === "tested").length, invalidated: zones.filter((z) => z.state === "invalidated").length },
  });
}

export function supportZones(bars: readonly OBar[], asOf: number, o: Parameters<typeof srZones>[2] = {}) {
  return zoneResult(bars, asOf, srZones(bars, asOf, o).filter((z) => z.role === "support"), () => "Support zone", () => SEMANTIC_COLORS.bullish, `support-${bars[asOf].t}`, "XSmart Zones", "Clusters of ≥2 confirmed swing pivots within 2×tolerance (0.5×ATR); support = whole zone below the last close");
}
export function resistanceZones(bars: readonly OBar[], asOf: number, o: Parameters<typeof srZones>[2] = {}) {
  return zoneResult(bars, asOf, srZones(bars, asOf, o).filter((z) => z.role === "resistance"), () => "Resistance zone", () => SEMANTIC_COLORS.bearish, `resistance-${bars[asOf].t}`, "XSmart Zones", "Clusters of ≥2 confirmed swing pivots within 2×tolerance (0.5×ATR); resistance = whole zone above the last close");
}
export function demandZones(bars: readonly OBar[], asOf: number, o: Parameters<typeof supplyDemandZones>[2] = {}) {
  return zoneResult(bars, asOf, supplyDemandZones(bars, asOf, o).filter((z) => z.kind === "demand"), (z) => `Demand zone · ${z.state}`, () => SEMANTIC_COLORS.bullish, `demand-${bars[asOf].t}`, "XSmart Zones", "Base of 1–5 bars with range ≤ 0.6×ATR followed by an up impulse with body ≥ 1.5×ATR; tested on return, invalidated on a close below the base");
}
export function supplyZones(bars: readonly OBar[], asOf: number, o: Parameters<typeof supplyDemandZones>[2] = {}) {
  return zoneResult(bars, asOf, supplyDemandZones(bars, asOf, o).filter((z) => z.kind === "supply"), (z) => `Supply zone · ${z.state}`, () => SEMANTIC_COLORS.bearish, `supply-${bars[asOf].t}`, "XSmart Zones", "Base of 1–5 bars with range ≤ 0.6×ATR followed by a down impulse with body ≥ 1.5×ATR; tested on return, invalidated on a close above the base");
}

// ---------------------------------------------------------------- 21 OI-confirmed, 22 VWAP-aligned
/** 21. Swing line whose leg is accompanied by an OI change (conventional build-up reading; not dealer positioning). */
export function oiConfirmedTrendline(bars: readonly OBar[], asOf: number, side: Side, o: TrendOpts & { minOiChangePct?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const have = bars.slice(0, asOf + 1).filter((b) => Number.isFinite(b.oi) && (b.oi as number) > 0).length;
  if (have < 0.8 * (asOf + 1)) return unavailable(["oi"], "data", "Open Interest is not available on this series (cash equities and indices have none; use a futures or options contract)");
  const f = findSwingLine(bars, asOf, side, o);
  if (!f) return notFound(`${side} swing trendline`);
  const oi0 = bars[f.a.i].oi!, oi1 = bars[asOf].oi!;
  const dOi = ((oi1 - oi0) / oi0) * 100, slope = slopeOf(f.L);
  const min = o.minOiChangePct ?? 2;
  const reading = dOi >= min ? (slope > 0 ? "long build-up" : "short build-up") : dOi <= -min ? (slope > 0 ? "short covering" : "long unwinding") : "no material OI change";
  const confirmed = (side === "support" && reading === "long build-up") || (side === "resistance" && reading === "short build-up");
  const r = lineResult(bars, asOf, side, f, `oi-${side}-${bars[asOf].t}`, "XInterest", `OI ${confirmed ? "confirmed" : "not confirmed"} ${side}`, `Swing ${side}; OI change from the first anchor to the last bar ≥ ${min}% in the direction conventionally read as ${side === "support" ? "long build-up" : "short build-up"}. An interpretation of aggregate OI, not participant positioning.`, o, [], { oiChangePct: +dOi.toFixed(3), reading, oiConfirmed: confirmed });
  r.overlay.evidence.push({ label: "OI change % (first anchor → last bar)", value: +dOi.toFixed(3), time: bars[asOf].t }, { label: "conventional reading", value: reading });
  r.drawings[0].style = { ...r.drawings[0].style, color: confirmed ? MODULE_COLORS.XInterest : SEMANTIC_COLORS.unavailable };
  return ok(r);
}

/** 22. Swing line compared with the anchored VWAP from its first pivot (LS fit of the AVWAP path). */
export function vwapAlignedTrendline(bars: readonly OBar[], asOf: number, side: Side, o: TrendOpts & { maxSlopeDiffAtr?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const f = findSwingLine(bars, asOf, side, o);
  if (!f) return notFound(`${side} swing trendline`);
  let pv = 0, vv = 0, missing = 0;
  const xs: number[] = [], ys: number[] = [];
  for (let i = f.a.i; i <= asOf; i++) {
    const v = bars[i].v ?? 0;
    if (!(v > 0)) missing++;
    pv += ((bars[i].h + bars[i].l + bars[i].c) / 3) * Math.max(0, v); vv += Math.max(0, v);
    if (vv > 0) { xs.push(i); ys.push(pv / vv); }
  }
  if (missing > 0.2 * (asOf - f.a.i + 1) || xs.length < 3) return unavailable(["volume"], "data", "Anchored VWAP needs volume on at least 80% of bars since the anchor");
  const fit = wls(xs, ys)!;
  const diff = Math.abs(slopeOf(f.L) - fit.slope) / (f.atr || Infinity);
  const aligned = Math.sign(slopeOf(f.L)) === Math.sign(fit.slope) && diff <= (o.maxSlopeDiffAtr ?? 0.05);
  const avwapLine = autoLine("trendline", bars, xs[0], fit.intercept + fit.slope * xs[0], asOf, fit.intercept + fit.slope * asOf, MODULE_COLORS.XVolume, "Auto · anchored VWAP trend", false);
  const r = lineResult(bars, asOf, side, f, `vwap-${side}-${bars[asOf].t}`, "XVolume", `VWAP-${aligned ? "aligned" : "divergent"} ${side}`, `Swing ${side} compared with an LS line through the VWAP anchored at its first pivot; aligned when slopes share a sign and differ by ≤ ${o.maxSlopeDiffAtr ?? 0.05}×ATR per bar`, o, [avwapLine], { aligned, slopeDiffAtrPerBar: +diff.toFixed(5), avwapAtAsOf: +ys[ys.length - 1].toFixed(4) });
  return ok(r);
}

// ---------------------------------------------------------------- 28–30 data-dependent
export function liquidityConfirmedTrendline(): Result<AutoResult> {
  return unavailable(["depth"], "B.40", "Needs verified historical order-book depth; no entitled depth feed is connected, so liquidity confirmation is not shown");
}
export function orderFlowConfirmedTrendline(): Result<AutoResult> {
  return unavailable(["classified-trades"], "B.34", "Needs trade-by-trade data with aggressor side; quote snapshots and cumulative volume are not trade events");
}

/** Unavailable result when no usable chain is supplied: missing, invalid provenance, or later than the chart's last bar. */
export function chainGate(bars: readonly OBar[], asOf: number, chain?: ChainInput): Unavailable | null {
  if (!chain) return unavailable(["option-chain", "greeks"], "B.42", "Needs a verified option-chain snapshot with Greeks for this underlying");
  const pe = validateProvenance(chain.provenance);
  if (pe.length) return unavailable(["option-chain"], "B.42", `Option-chain provenance invalid: ${pe.join(", ")}`);
  if (chain.provenance.exchangeTime !== null && chain.provenance.exchangeTime > bars[asOf].t + 86400) return unavailable(["option-chain"], "B.42", "Chain snapshot is later than the chart's last bar");
  return null;
}
/** Unsigned OI-weighted gamma per strike (Γ·OI·lot·S²·1%), its total and the 3 largest strikes. No sign, no dealer side. */
export function unsignedGex(chain: ChainInput) {
  const gex = chain.strikes.map((s) => ({ strike: s.strike, gex: (s.callGamma * s.callOI + s.putGamma * s.putOI) * chain.multiplier * chain.spot * chain.spot * 0.01 }));
  return { gex, total: gex.reduce((a, g) => a + g.gex, 0), top: [...gex].sort((a, b) => b.gex - a.gex).slice(0, 3) };
}

export type ChainInput = { provenance: Provenance; spot: number; multiplier: number; strikes: { strike: number; callGamma: number; putGamma: number; callOI: number; putOI: number }[] };
/** 30. Unsigned OI-weighted gamma near the trendline's current price (a confluence of levels, not a directional call). */
export function gammaConfluenceTrendline(bars: readonly OBar[], asOf: number, side: Side, chain?: ChainInput, o: TrendOpts & { nearAtr?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const gate = chainGate(bars, asOf, chain);
  if (gate) return gate;
  const f = findSwingLine(bars, asOf, side, o);
  if (!f) return notFound(`${side} swing trendline`);
  const px = lineAt(f.L, asOf), near = (o.nearAtr ?? 1) * f.atr;
  const { total, top } = unsignedGex(chain!);
  const hits = top.filter((g) => Math.abs(g.strike - px) <= near);
  const r = lineResult(bars, asOf, side, f, `gex-${side}-${bars[asOf].t}`, "XGamma", hits.length ? `gamma confluence ${side}` : `${side} (no gamma confluence)`, `Swing ${side}; confluence when one of the 3 strikes with the largest unsigned OI-weighted gamma (Γ·OI·lot·S²·1%) lies within ${o.nearAtr ?? 1}×ATR of the line's current price. Unsigned aggregate: no dealer positioning or direction is implied.`, o, hits.map((h) => ({ type: "horizontal-line", points: [{ time: bars[asOf].t, price: h.strike }], style: { color: MODULE_COLORS.XGamma, lineStyle: "dotted" }, text: `Unsigned gamma ${(h.gex / (total || 1) * 100).toFixed(0)}% of total` })), { confluence: hits.length > 0, strikes: hits.map((h) => h.strike).join(","), linePrice: +px.toFixed(4) });
  r.overlay.dataQuality = chain!.provenance.quality;
  return ok(r);
}
