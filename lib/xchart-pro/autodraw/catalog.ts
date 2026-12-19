/**
 * Auto Draw catalogue (Addendum D, package S.05). The seventeen automatic analytical drawings of the Auto Draw menu,
 * each mapped onto an analytical engine that already exists in XChart PRO. Nothing here is a new detector: entries
 * either run an existing causal generator (B.04–B.07 automatic tools, the B.05 channel fitter, the B.23 volume
 * profile, the B.41 sweep detector, the swing-pivot engine) and return ordinary drawing specs, or switch on the chart
 * module that already owns the drawing (XInterest strike profile, XGamma levels, XSmart Zones, XFrame).
 *
 * Causality: every generator reads bars[0..asOf] only, where asOf is the last completed bar. Anchors never lie after
 * asOf. Data-dependent entries return an explicit unavailable result instead of an estimate.
 * Methodology: docs/project/XCHART_AUTO_DRAW_SPECIFICATION.md.
 */
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import type { DataCapability } from "../contracts/market-data.ts";
import { ok, unavailable, type Result } from "../contracts/provenance.ts";
import { AUTO_TOOL_BY_ID, collect, type AutoRun } from "../auto-tools.ts";
import { atrAt, checkAsOf, ev, lineAt, overlay, pivots, type AutoResult, type OBar } from "../analytics/core.ts";
import { fitOn } from "../analytics/channel.ts";
import { regressionDrawing } from "../analytics/channel-auto.ts";
import { autoSwingTrendline } from "../analytics/trend.ts";
import { volumeProfile } from "../analytics/volume-profile.ts";
import { stopRunSweeps } from "../liquidity/sweeps.ts";
import { MODULE_COLORS, SEMANTIC_COLORS } from "../tokens.ts";

export const AUTO_DRAW_VERSION = "autodraw-1";

export const AUTO_DRAW_IDS = [
  "trendlines", "support-resistance", "supply-demand", "parallel-channel", "regression-channel",
  "fib-retracement", "fib-extension", "fib-confluence", "pitchfork", "breakout-levels",
  "volume-profile-levels", "anchored-vwap", "oi-concentration", "liquidity-zones", "gamma-levels",
  "xsmart-zones", "xframe-levels",
] as const;
export type AutoDrawId = (typeof AUTO_DRAW_IDS)[number];

/** Chart modules that already own a drawing layer; Auto Draw switches them on rather than duplicating them. */
export type AutoDrawModule = "xinterest" | "gex" | "xsmartzones" | "xframe";

export type AutoDrawGroup = "Trend and structure" | "Channels" | "Fibonacci and pitchfork" | "Volume and liquidity" | "Derivatives" | "XChart modules";

export type AutoDrawItem = {
  id: AutoDrawId;
  name: string;
  group: AutoDrawGroup;
  /** "drawing": runs a generator at the last completed bar; "module": switches on an existing chart module's layer. */
  kind: "drawing" | "module";
  requires: DataCapability[];
  /** Existing engine reused, with its package. */
  engine: string;
  /** Data the entry reads. */
  data: string;
  methodology: string;
  /** What the drawing does not mean. */
  limits: string;
  /** Fewest completed bars the generator needs. */
  minBars: number;
  run?: (bars: readonly OBar[], asOf: number) => AutoRun;
  module?: AutoDrawModule;
};

const tool = (...ids: string[]) => (bars: readonly OBar[], asOf: number): AutoRun => {
  const runs = ids.map((id) => AUTO_TOOL_BY_ID[id].run(bars, asOf));
  return { drawings: runs.flatMap((r) => r.drawings), overlays: runs.flatMap((r) => r.overlays), unavailable: runs.flatMap((r) => r.unavailable), summary: runs.flatMap((r) => r.summary) };
};
const one = (f: (b: readonly OBar[], a: number) => Result<AutoResult>) => (b: readonly OBar[], a: number) => collect([f(b, a)]);
const fmt = (x: number) => +x.toFixed(4);
const usable = (b: OBar) => Number.isFinite(b.v) && (b.v as number) > 0;

// ------------------------------------------------------------------------------------------- parallel channel
/**
 * Parallel channel on the most recent swing trendline (B.04 #11): the base line passes through the latest two
 * confirmed swing pivots; the parallel line passes through the most extreme opposite price between the first anchor
 * and the evaluation bar. Of the support and resistance lines, the one whose second anchor is more recent is used.
 */
export function autoParallelChannel(bars: readonly OBar[], asOf: number): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const idx = new Map(bars.map((b, i) => [b.t, i]));
  const cands = (["support", "resistance"] as const).map((side) => ({ side, r: autoSwingTrendline(bars, asOf, side) }))
    .filter((x): x is { side: "support" | "resistance"; r: { status: "ok"; value: AutoResult } } => x.r.status === "ok" && x.r.value.drawings[0]?.points.length === 2);
  if (!cands.length) return unavailable(["history"], "none", "No confirmed swing trendline yet: a parallel channel needs two confirmed swing pivots on one side");
  const pick = cands.map((c) => ({ ...c, i2: idx.get(c.r.value.drawings[0].points[1].time) ?? -1 })).sort((a, b) => b.i2 - a.i2)[0];
  const [a, b] = pick.r.value.drawings[0].points;
  const i1 = idx.get(a.time)!, i2 = pick.i2;
  const L = { i1, p1: a.price, i2, p2: b.price };
  let far = i1, dev = 0;
  for (let i = i1; i <= asOf; i++) {
    const d = pick.side === "support" ? bars[i].h - lineAt(L, i) : lineAt(L, i) - bars[i].l;
    if (d > dev) { dev = d; far = i; }
  }
  if (!(dev > 0)) return unavailable(["history"], "none", "Price has not moved away from the swing line; the channel has no width");
  const color = pick.side === "support" ? SEMANTIC_COLORS.bullish : SEMANTIC_COLORS.bearish;
  const third = pick.side === "support" ? bars[far].h : bars[far].l;
  const d: DrawingSpec = { type: "parallel-channel", points: [a, b, { time: bars[far].t, price: third }], style: { color, lineStyle: "dashed", fillOpacity: 0.05, extendRight: true }, text: `Auto · parallel channel (${pick.side} base)` };
  const confirm = Math.max(i2, far);
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `autodraw-parallel-${bars[asOf].t}`, module: "XDraw", bars, asOf, formation: i1, confirmation: confirm, drawings: [d],
      methodology: `Base line: the B.04 automatic swing trendline through confirmed swing ${pick.side === "support" ? "lows" : "highs"}. Parallel line through the ${pick.side === "support" ? "highest high" : "lowest low"} between the first anchor and the last completed bar.`,
      evidence: [{ label: "anchor 1", value: fmt(a.price), time: a.time }, { label: "anchor 2", value: fmt(b.price), time: b.time }, { label: "channel width", value: fmt(dev), time: bars[far].t }],
      invalidation: { rule: "a close beyond either line (extended right)" },
      lifecycle: [ev(bars, "CONFIRMED", confirm, "base line and width known on completed bars")],
    }),
    stats: { base: pick.side, width: fmt(dev), widthAtr: fmt(dev / atrAt(bars, asOf)) },
  });
}

// ----------------------------------------------------------------------------------------- regression channel
/** Regression channel (B.05 fitter): OLS of close over the last `window` completed bars ± 2 population σ. */
export function autoRegressionChannel(bars: readonly OBar[], asOf: number, window = 100, k = 2): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const from = Math.max(0, asOf - window + 1);
  if (asOf - from + 1 < 20) return unavailable(["history"], "none", "Need at least 20 completed bars for a regression channel");
  const r = fitOn("regression", bars, from, asOf, { multiplier: k });
  if (r.status !== "ok") return r;
  const ch = r.value;
  const d = regressionDrawing(bars, ch, k, MODULE_COLORS.XDraw, `Auto · regression channel (${asOf - from + 1} bars, ±${k}σ)`);
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `autodraw-regression-${bars[asOf].t}`, module: "XDraw", bars, asOf, formation: from, confirmation: asOf, drawings: [d],
      methodology: `Ordinary least squares of close on bar index over the last ${asOf - from + 1} completed bars; bands at ±${k} population standard deviations of the residuals (B.05 channel fitter).`,
      evidence: [{ label: "slope per bar", value: fmt(ch.stats.slopePerBar as number) }, { label: "R²", value: fmt(ch.stats.r2 as number) }],
      invalidation: { rule: "a close beyond either band" },
      lifecycle: [ev(bars, "CONFIRMED", asOf, "fitted on completed bars")],
    }),
    stats: { slopePerBar: fmt(ch.stats.slopePerBar as number), r2: fmt(ch.stats.r2 as number), bars: asOf - from + 1 },
  });
}

// ------------------------------------------------------------------------------------------- breakout levels
/**
 * Breakout levels: the latest confirmed swing high (breakout level) and swing low (breakdown level) from the shared
 * pivot engine. Each level records whether a later completed close has crossed it, and when.
 */
export function autoBreakoutLevels(bars: readonly OBar[], asOf: number, k = 3): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const ps = pivots(bars, asOf, k);
  const hi = [...ps].reverse().find((p) => p.kind === "high"), lo = [...ps].reverse().find((p) => p.kind === "low");
  if (!hi && !lo) return unavailable(["history"], "none", `No confirmed swing pivot yet (needs ${k} bars on each side)`);
  const drawings: DrawingSpec[] = [], evidence: { label: string; value: number | string; time?: number }[] = [], stats: Record<string, string | number | null> = {};
  const lifecycle = [];
  for (const p of [hi, lo]) {
    if (!p) continue;
    const up = p.kind === "high";
    let crossed: number | null = null;
    for (let i = p.i + 1; i <= asOf && crossed === null; i++) if (up ? bars[i].c > p.price : bars[i].c < p.price) crossed = i;
    // A close beyond the level before the pivot was confirmed is still reported: it happened on completed bars.
    const name = up ? "breakout level" : "breakdown level";
    const state = crossed === null ? "not crossed" : `crossed ${new Date(bars[crossed].t * 1000).toISOString().slice(0, 10)}`;
    drawings.push({ type: "horizontal-line", points: [{ time: bars[p.i].t, price: p.price }], style: { color: up ? SEMANTIC_COLORS.bullish : SEMANTIC_COLORS.bearish, lineStyle: crossed === null ? "dashed" : "dotted", lineWidth: 1 }, text: `Auto · ${name} · ${state}` });
    evidence.push({ label: `swing ${p.kind}`, value: fmt(p.price), time: bars[p.i].t });
    stats[up ? "breakoutLevel" : "breakdownLevel"] = fmt(p.price);
    stats[up ? "breakoutCrossedAt" : "breakdownCrossedAt"] = crossed === null ? null : bars[crossed].t;
    lifecycle.push(ev(bars, "CONFIRMED", p.confirmedAt, `swing ${p.kind} confirmed ${k} bars later`));
    if (crossed !== null) lifecycle.push(ev(bars, "INVALIDATED", crossed, `close ${up ? "above" : "below"} the level`));
  }
  const first = Math.min(...[hi, lo].filter((p) => !!p).map((p) => p!.i)), conf = Math.max(...[hi, lo].filter((p) => !!p).map((p) => p!.confirmedAt));
  return ok({
    drawings,
    overlay: overlay({
      id: `autodraw-breakout-${bars[asOf].t}`, module: "XDraw", bars, asOf, formation: first, confirmation: conf, drawings, evidence, lifecycle,
      methodology: `Latest confirmed swing high and swing low (pivot with ${k} bars on each side, known ${k} bars after it). A level is crossed by the first completed close beyond it.`,
      invalidation: { rule: "a close beyond the level marks it crossed; a crossed level is drawn dotted" },
    }),
    stats,
  });
}

// ------------------------------------------------------------------------------------ volume profile levels
/** POC, value-area high and value-area low of the B.23 volume profile over the last `window` completed bars. */
export function autoVolumeProfileLevels(bars: readonly OBar[], asOf: number, window = 250, rows = 50, va = 0.7): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const from = Math.max(0, asOf - window + 1), w = bars.slice(from, asOf + 1);
  const share = w.filter(usable).length / w.length;
  if (share < 0.8) return unavailable(["volume"], "data", `Volume is missing on ${Math.round((1 - share) * 100)}% of the window (an index or a derived series); profile levels would be misleading`);
  const vp = volumeProfile(w, rows, va);
  if (!vp || !(vp.total > 0)) return unavailable(["volume"], "data", "No traded volume in the window");
  const t0 = bars[from].t;
  const ray = (price: number, text: string, color: string, solid: boolean): DrawingSpec => ({ type: "horizontal-line", points: [{ time: t0, price }], style: { color, lineStyle: solid ? "solid" : "dashed", lineWidth: 1 }, text });
  const c = MODULE_COLORS.XVolume;
  const drawings = [ray(vp.pocPrice, "Auto · POC", c, true), ray(vp.vah, `Auto · VAH (${Math.round(va * 100)}%)`, c, false), ray(vp.val, `Auto · VAL (${Math.round(va * 100)}%)`, c, false)];
  return ok({
    drawings,
    overlay: overlay({
      id: `autodraw-vp-${bars[asOf].t}`, module: "XVolume", bars, asOf, formation: from, confirmation: asOf, drawings,
      methodology: `Volume profile of the last ${w.length} completed bars in ${rows} price rows; each bar's volume is spread uniformly over its high–low range. POC = row with the most volume; the value area grows from the POC towards the larger neighbouring row until it holds ${Math.round(va * 100)}% of the volume (B.23).`,
      evidence: [{ label: "POC", value: fmt(vp.pocPrice) }, { label: "VAH", value: fmt(vp.vah) }, { label: "VAL", value: fmt(vp.val) }, { label: "bars with volume", value: `${Math.round(share * 100)}%` }],
      invalidation: { rule: "levels are recomputed on every new completed bar" },
      lifecycle: [ev(bars, "CONFIRMED", asOf, "computed on completed bars")],
    }),
    stats: { poc: fmt(vp.pocPrice), vah: fmt(vp.vah), val: fmt(vp.val), bars: w.length },
  });
}

// ------------------------------------------------------------------------------------------- anchored VWAP
/** Anchored VWAP (B.11 drawing tool) anchored at the most recent confirmed swing pivot. */
export function autoAnchoredVwap(bars: readonly OBar[], asOf: number, k = 5): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const p = pivots(bars, asOf, k).at(-1);
  if (!p) return unavailable(["history"], "none", `No confirmed swing pivot yet (needs ${k} bars on each side)`);
  const w = bars.slice(p.i, asOf + 1), share = w.filter(usable).length / w.length;
  if (share < 0.8) return unavailable(["volume"], "data", `Volume is missing on ${Math.round((1 - share) * 100)}% of the bars since the anchor; a volume-weighted average would be misleading`);
  const d: DrawingSpec = { type: "anchored-vwap", points: [{ time: bars[p.i].t, price: p.price }], style: { color: MODULE_COLORS.XVolume, multiplier: 1, fillOpacity: 0.05 }, text: `Auto · AVWAP from swing ${p.kind}` };
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `autodraw-avwap-${bars[asOf].t}`, module: "XVolume", bars, asOf, formation: p.i, confirmation: p.confirmedAt, drawings: [d],
      methodology: `Anchor: the most recent confirmed swing ${p.kind} (pivot with ${k} bars on each side). The B.11 anchored-VWAP tool then computes the volume-weighted average of typical price from the anchor ± 1 volume-weighted σ.`,
      evidence: [{ label: `swing ${p.kind}`, value: fmt(p.price), time: bars[p.i].t }],
      invalidation: { rule: "re-anchored when a newer swing pivot is confirmed" },
      lifecycle: [ev(bars, "CONFIRMED", p.confirmedAt, "anchor pivot confirmed")],
    }),
    stats: { anchor: p.kind, anchorTime: bars[p.i].t },
  });
}

// -------------------------------------------------------------------------------------------- liquidity zones
/**
 * Clusters of ≥ 2 confirmed swing pivots of ONE kind (highs, or lows) within 2 × 0.25×ATR, the B.04 zone-clustering
 * tolerance, from the shared pivot engine. A high cluster is dropped once a completed close after its confirmation is
 * above it by more than the tolerance (a low cluster: below it), so it describes resting liquidity not yet taken.
 */
export function equalExtremes(bars: readonly OBar[], asOf: number, kind: "high" | "low", k = 3, lookback = 300) {
  const atr = atrAt(bars, asOf), tol = 0.25 * atr;
  const ps = pivots(bars, asOf, k, Math.max(0, asOf - lookback)).filter((p) => p.kind === kind).sort((a, b) => a.price - b.price);
  const groups: (typeof ps)[] = [];
  for (const p of ps) {
    const g = groups[groups.length - 1];
    if (g && p.price - g[0].price <= 2 * tol) g.push(p);
    else groups.push([p]);
  }
  const out: { kind: "high" | "low"; lo: number; hi: number; first: number; confirmed: number; count: number }[] = [];
  for (const g of groups) {
    if (g.length < 2) continue;
    const byTime = [...g].sort((a, b) => a.i - b.i);
    const lo = Math.min(...g.map((p) => p.price)), hi = Math.max(...g.map((p) => p.price)), confirmed = byTime[1].confirmedAt;
    let taken = false;
    for (let i = confirmed + 1; i <= asOf && !taken; i++) taken = kind === "high" ? bars[i].c > hi + tol : bars[i].c < lo - tol;
    if (!taken) out.push({ kind, lo, hi, first: byTime[0].i, confirmed, count: g.length });
  }
  const close = bars[asOf].c;
  return out.sort((a, b) => Math.abs((a.lo + a.hi) / 2 - close) - Math.abs((b.lo + b.hi) / 2 - close)).slice(0, 3);
}


/**
 * Liquidity zones from bars: clusters of equal swing highs/lows (the B.04 zone clustering) that price has not closed
 * through, where resting orders are conventionally assumed, plus the latest confirmed stop-run sweeps (B.41).
 * Bars cannot show resting orders: zones are a price-structure reading, not observed liquidity.
 */
export function autoLiquidityZones(bars: readonly OBar[], asOf: number): Result<AutoResult> {
  checkAsOf(bars, asOf);
  if (asOf < 30) return unavailable(["history"], "none", "Need at least 30 completed bars");
  const zones = [...equalExtremes(bars, asOf, "high"), ...equalExtremes(bars, asOf, "low")];
  const sw = stopRunSweeps(bars.slice(0, asOf + 1)).sweeps.filter((s) => s.confirmIndex <= asOf).slice(-3);
  if (!zones.length && !sw.length) return unavailable(["history"], "none", "No cluster of equal highs or lows and no confirmed sweep in the window");
  const drawings: DrawingSpec[] = [];
  for (const z of zones) {
    const buy = z.kind === "high", i0 = z.first, i1 = Math.min(asOf, i0 + 1);
    drawings.push({ type: "price-zone", points: [{ time: bars[i0].t, price: z.hi }, { time: bars[i1].t, price: z.lo }], style: { color: MODULE_COLORS.XLiquidity, fillOpacity: 0.1, lineStyle: "dotted", extendRight: true }, text: `Auto · ${buy ? "buy-side" : "sell-side"} liquidity (${z.count} equal ${buy ? "highs" : "lows"})` });
  }
  for (const s of sw) drawings.push({ type: "horizontal-line", points: [{ time: bars[s.levelIndex].t, price: s.level }], style: { color: MODULE_COLORS.XLiquidity, lineStyle: "dotted", lineWidth: 1 }, text: `Auto · ${s.kind === "high-sweep" ? "high" : "low"} swept ${new Date(bars[s.confirmIndex].t * 1000).toISOString().slice(0, 10)}` });
  const first = Math.min(...zones.map((z) => z.first), ...sw.map((s) => s.levelIndex));
  return ok({
    drawings,
    overlay: overlay({
      id: `autodraw-liquidity-${bars[asOf].t}`, module: "XLiquidity", bars, asOf, formation: first, confirmation: asOf, drawings,
      methodology: "Clusters of ≥2 confirmed swing highs only (buy-side) or swing lows only (sell-side) within 0.5×ATR that no later completed close has crossed by more than 0.25×ATR (B.04 clustering tolerance, applied per pivot kind; up to three of each, nearest the close), and the last three confirmed stop-run sweeps (B.41: trade beyond the prior 20-bar extreme and close back inside within 2 bars).",
      evidence: [{ label: "unswept clusters", value: zones.length }, { label: "recent sweeps", value: sw.length }],
      invalidation: { rule: "a cluster stops being drawn once a completed close crosses it" },
      lifecycle: [ev(bars, "CONFIRMED", asOf, "computed on completed bars")],
    }),
    stats: { clusters: zones.length, sweeps: sw.length },
  });
}

// ----------------------------------------------------------------------------------------------- catalogue
const ONLY_BARS = "Completed OHLC bars of the chart (no volume, OI or option data).";
const NOT_ADVICE = "A geometric construction from past bars: not a forecast, a probability or a trade instruction.";

export const AUTO_DRAW_ITEMS: readonly AutoDrawItem[] = [
  { id: "trendlines", name: "Automatic trendlines", group: "Trend and structure", kind: "drawing", requires: ["ohlcv"], engine: "B.04 #11 automatic swing trendline (analytics/trend.ts)", data: ONLY_BARS, minBars: 20,
    methodology: "Support and resistance lines through confirmed swing lows / highs: the most recent pivot paired with the nearest of its five predecessors such that no close between them lies beyond the line by more than the tolerance; extended to the right.", limits: NOT_ADVICE, run: tool("auto-swing-trendline") },
  { id: "support-resistance", name: "Support and resistance", group: "Trend and structure", kind: "drawing", requires: ["ohlcv"], engine: "B.04 #12–13 support and resistance zones (analytics/trend.ts)", data: ONLY_BARS, minBars: 20,
    methodology: "Clusters of ≥2 confirmed swing pivots within 2× tolerance (0.5×ATR); support = whole zone below the last close, resistance = whole zone above it. The six zones nearest the close.", limits: NOT_ADVICE, run: tool("auto-support-zone", "auto-resistance-zone") },
  { id: "supply-demand", name: "Supply and demand zones", group: "Trend and structure", kind: "drawing", requires: ["ohlcv"], engine: "B.04 #14–15 supply and demand zones (analytics/trend.ts)", data: ONLY_BARS, minBars: 20,
    methodology: "Base of 1–5 bars with range ≤ 0.6×ATR followed by an impulse with body ≥ 1.5×ATR: an up impulse makes the base a demand zone, a down impulse a supply zone; tested on return, invalidated by a close through the base.", limits: NOT_ADVICE, run: tool("auto-supply-zone", "auto-demand-zone") },
  { id: "breakout-levels", name: "Breakout levels", group: "Trend and structure", kind: "drawing", requires: ["ohlcv"], engine: "Swing-pivot engine (analytics/core.ts pivots), shared by B.04", data: ONLY_BARS, minBars: 10,
    methodology: "Latest confirmed swing high (breakout level) and swing low (breakdown level); each shows whether a completed close has crossed it.", limits: "A crossed level is a historical fact on completed bars, not a signal to trade.", run: one(autoBreakoutLevels) },
  { id: "parallel-channel", name: "Parallel channels", group: "Channels", kind: "drawing", requires: ["ohlcv"], engine: "B.04 #11 swing trendline + B.05 parallel-channel drawing primitive", data: ONLY_BARS, minBars: 20,
    methodology: "Base line: the automatic swing trendline on the side whose second anchor is more recent; the parallel line passes through the most extreme opposite price since the first anchor.", limits: NOT_ADVICE, run: one(autoParallelChannel) },
  { id: "regression-channel", name: "Regression channels", group: "Channels", kind: "drawing", requires: ["ohlcv"], engine: "B.05 channel fitter, regression method (analytics/channel.ts)", data: ONLY_BARS, minBars: 20,
    methodology: "Ordinary least squares of close on bar index over the last 100 completed bars, bands at ±2 population standard deviations of the residuals.", limits: "R² describes the in-sample fit only; it is not a probability that price stays inside.", run: one((b, a) => autoRegressionChannel(b, a)) },
  { id: "fib-retracement", name: "Automatic Fibonacci retracement", group: "Fibonacci and pitchfork", kind: "drawing", requires: ["ohlcv"], engine: "B.06 #12 automatic Fibonacci retracement (analytics/fib.ts)", data: ONLY_BARS, minBars: 20,
    methodology: "Retracement (end − (end − start)·r) of the last swing of an alternating sequence of pivots confirmed 3 bars later, legs ≥ 2×ATR(14).", limits: "Ratios are conventional; price reacting near them is not evidence that they cause reactions.", run: tool("auto-fib-retracement") },
  { id: "fib-extension", name: "Automatic Fibonacci extension", group: "Fibonacci and pitchfork", kind: "drawing", requires: ["ohlcv"], engine: "B.06 #13 automatic Fibonacci extension (analytics/fib.ts)", data: ONLY_BARS, minBars: 20,
    methodology: "Projection of swing A→B from C (the last three alternating confirmed pivots): C + (B − A)·r.", limits: "Extension levels are projections, not targets.", run: tool("auto-fib-extension") },
  { id: "fib-confluence", name: "Fibonacci confluence", group: "Fibonacci and pitchfork", kind: "drawing", requires: ["ohlcv"], engine: "B.06 #15 Fibonacci cluster zones (analytics/fib.ts)", data: ONLY_BARS, minBars: 30,
    methodology: "Retracements (38.2–78.6%) of the last 6 confirmed swings and extensions (100–161.8%) of the last swing triples, clustered within 0.3×ATR(14); a zone needs ≥ 3 levels from ≥ 2 swings; up to 5 zones ranked by member count.", limits: "More overlapping levels is a count of coincidences, not a higher probability.", run: tool("auto-fib-cluster") },
  { id: "pitchfork", name: "Automatic Pitchfork", group: "Fibonacci and pitchfork", kind: "drawing", requires: ["ohlcv"], engine: "B.07 #5 automatic pitchfork (analytics/pitchfork.ts)", data: ONLY_BARS, minBars: 20,
    methodology: "Andrews pitchfork: median line from A through the midpoint of B–C, tines through B and C; anchors are the last three alternating confirmed pivots (confirmed 3 bars later, legs ≥ 2×ATR(14)).", limits: NOT_ADVICE, run: tool("auto-pitchfork") },
  { id: "volume-profile-levels", name: "Volume profile levels", group: "Volume and liquidity", kind: "drawing", requires: ["ohlcv", "volume"], engine: "B.23 volume profile (analytics/volume-profile.ts)", data: "Completed bars with traded volume (at least 80% of the window).", minBars: 20,
    methodology: "POC, value-area high and value-area low (70%) of the volume profile of the last 250 completed bars in 50 price rows.", limits: "Bar volume is spread evenly over each bar's range; it is not a tick-level profile.", run: one((b, a) => autoVolumeProfileLevels(b, a)) },
  { id: "anchored-vwap", name: "Anchored VWAP", group: "Volume and liquidity", kind: "drawing", requires: ["ohlcv", "volume"], engine: "B.11 anchored-VWAP drawing tool, anchored by the swing-pivot engine", data: "Completed bars with traded volume since the anchor.", minBars: 12,
    methodology: "Anchored at the most recent confirmed swing pivot (5 bars on each side); volume-weighted average of typical price from the anchor ± 1 volume-weighted σ.", limits: "The average includes bars up to the latest loaded bar.", run: one((b, a) => autoAnchoredVwap(b, a)) },
  { id: "liquidity-zones", name: "Liquidity zones", group: "Volume and liquidity", kind: "drawing", requires: ["ohlcv"], engine: "B.04 zone clustering + B.41 stop-run sweep detector (liquidity/sweeps.ts)", data: ONLY_BARS + " Order-book depth is not used (not available).", minBars: 31,
    methodology: "Clusters of ≥ 2 swing highs (buy-side) or ≥ 2 swing lows (sell-side) at the same level, never mixing the two, that no later close has crossed; and the last three confirmed stop-run sweeps.", limits: "Bars cannot show resting orders: these zones are where stops are conventionally assumed, not observed liquidity.", run: one(autoLiquidityZones) },
  { id: "oi-concentration", name: "OI concentration zones", group: "Derivatives", kind: "module", module: "xinterest", requires: ["ohlcv", "oi"], engine: "B.24 XInterest latest-session strike profile (analytics/xinterest.ts strikeProfile)", data: "End-of-day NSE F&O open interest by strike for the latest stored session.", minBars: 1,
    methodology: "Call and put open interest by strike for the selected expiry, drawn at strike prices; the largest concentrations stand out as the longest bars.", limits: "Open interest shows contracts outstanding; it does not show who holds them or dealer positioning." },
  { id: "gamma-levels", name: "Gamma Exposure levels", group: "Derivatives", kind: "module", module: "gex", requires: ["ohlcv", "option-chain", "greeks"], engine: "B.44 XGamma levels (gamma/levels.ts) on the B.42 modelled gamma exposure", data: "Option chain with model Greeks for the underlying.", minBars: 1,
    methodology: "Call wall and put wall (strikes with the largest modelled call / put gamma exposure Γ·OI·S²·1%) and the gamma flip (spot at which total exposure under a stated sign scenario changes sign), with its uncertainty band.", limits: "Modelled from OI with an assumed sign convention: an estimate, not actual dealer positioning." },
  { id: "xsmart-zones", name: "XSmart Zones", group: "XChart modules", kind: "module", module: "xsmartzones", requires: ["ohlcv"], engine: "B.57 XSmart Zones (studies/xsmartzones.ts)", data: ONLY_BARS, minBars: 1,
    methodology: "Merges price zones from independent factors (confirmed swing structure, supply and demand, previous-period high/low/close, period-anchored VWAP, period volume-profile edges) into one set; each zone lists its factors, formation bar, a documented 0–100 rank (not a probability), lifecycle and invalidation.", limits: NOT_ADVICE },
  { id: "xframe-levels", name: "XFrame levels", group: "XChart modules", kind: "module", module: "xframe", requires: ["ohlcv"], engine: "B.52 XFrame Intelligence (studies/xframe.ts)", data: ONLY_BARS, minBars: 1,
    methodology: "Per completed period (IST session intraday, week on daily bars): POC, VAH and VAL of the 70% value area, the open located against the previous period's value, acceptance or rejection at the previous value edges, and value migration.", limits: NOT_ADVICE },
];

export const AUTO_DRAW_BY_ID: Readonly<Record<AutoDrawId, AutoDrawItem>> = Object.fromEntries(AUTO_DRAW_ITEMS.map((i) => [i.id, i])) as Record<AutoDrawId, AutoDrawItem>;
export const AUTO_DRAW_GROUPS: readonly AutoDrawGroup[] = ["Trend and structure", "Channels", "Fibonacci and pitchfork", "Volume and liquidity", "Derivatives", "XChart modules"];

/**
 * Modules to switch when the Auto Draw configuration in force changes (another instrument, an edit, a scope change):
 * modules selected only by the previous configuration are switched off, newly selected ones on. Modules the previous
 * configuration did not select are left as they are.
 */
export function moduleDiff(prev: readonly string[], next: readonly string[]): { on: AutoDrawModule[]; off: AutoDrawModule[] } {
  const mod = (ids: readonly string[]) => new Set(ids.map((id) => AUTO_DRAW_BY_ID[id as AutoDrawId]).filter((i) => i?.kind === "module").map((i) => i.module!));
  const a = mod(prev), b = mod(next);
  return { on: [...b].filter((m) => !a.has(m)), off: [...a].filter((m) => !b.has(m)) };
}

/** Why an item cannot run with the given capabilities and bar count, or null when it can. */
export function itemAvailability(item: AutoDrawItem, caps: ReadonlySet<string>, completedBars: number): string | null {
  const missing = item.requires.filter((c) => !caps.has(c));
  if (missing.length) return `Needs ${missing.join(", ")}, which this chart does not provide`;
  if (item.kind === "drawing" && completedBars < item.minBars) return `Needs at least ${item.minBars} completed bars (this chart has ${completedBars})`;
  return null;
}
