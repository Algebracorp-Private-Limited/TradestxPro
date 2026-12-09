/**
 * Automatic Fibonacci tools and confluence analytics (B.06 tools 12–22). Causal: every function reads bars[0..asOf]
 * only; swings come from confirmed pivots (k bars after the extreme). Fibonacci ratios describe where price is
 * relative to a prior swing; nothing here implies they guarantee a market outcome.
 * Methodology: docs/project/XCHART_FIBONACCI_METHODOLOGY.md.
 */
import { FIB_EXTENSION_COMMON, FIB_RETRACEMENT, fibExtensionLevels, fibRetracementLevels } from "../../xchart-sdk/drawings/geometry.ts";
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import type { LifecycleEvent } from "../contracts/overlay.ts";
import { ok, unavailable, type Result } from "../contracts/provenance.ts";
import type { FrameLevel, FrameLevelSource, SmartZone, SmartZoneProvider } from "../contracts/zones.ts";
import { MODULE_COLORS, SEMANTIC_COLORS } from "../tokens.ts";
import { CALC_VERSION, atrAt, autoLabel, autoZone, checkAsOf, ev, overlay, pivots, type AutoResult, type OBar, type Pivot } from "./core.ts";
import { chainGate, resample, unsignedGex, type ChainInput } from "./trend.ts";

export type FibOpts = { k?: number; minAtr?: number };
const r4 = (x: number) => +x.toFixed(4);
const GOLDEN: [number, number] = [0.5, 0.618];
export const ZONE_RATIOS = [0.382, 0.5, 0.618, 0.786];
const EXT_LEVELS = [0, 0.618, 1, ...FIB_EXTENSION_COMMON];

// ---------------------------------------------------------------- swings
/**
 * Alternating swing pivots from confirmed pivots: a same-kind pivot that is more extreme replaces the last one; an
 * opposite pivot starts a new leg only if the move is at least `minAtr`×ATR(14) measured at its confirmation bar.
 */
export function zigzag(bars: readonly OBar[], asOf: number, o: FibOpts = {}): Pivot[] {
  checkAsOf(bars, asOf);
  const k = o.k ?? 3, m = o.minAtr ?? 2;
  const out: Pivot[] = [];
  for (const p of pivots(bars, asOf, k)) {
    const last = out[out.length - 1];
    if (!last) { out.push(p); continue; }
    if (p.kind === last.kind) {
      if (p.kind === "high" ? p.price > last.price : p.price < last.price) out[out.length - 1] = p;
      continue;
    }
    if (Math.abs(p.price - last.price) >= m * atrAt(bars, p.confirmedAt)) out.push(p);
  }
  return out;
}
/** Time at which a swing (two pivots) is knowable: the later pivot's confirmation bar. */
const known = (...ps: Pivot[]) => Math.max(...ps.map((p) => p.confirmedAt));

function retracementDrawing(bars: readonly OBar[], s: Pivot, e: Pivot, color: string, text: string, levels: readonly number[] = FIB_RETRACEMENT): DrawingSpec {
  return { type: "fib-retracement", points: [{ time: bars[s.i].t, price: s.price }, { time: bars[e.i].t, price: e.price }], style: { color, lineStyle: "dashed", levels: [...levels] }, text };
}
const retr = (s: Pivot, e: Pivot, ratios: readonly number[]) => fibRetracementLevels(s.price, e.price, ratios)!;

// ---------------------------------------------------------------- 22. zone lifecycle
export type FibLife = { events: LifecycleEvent[]; state: string; deepest: number };
/**
 * Lifecycle of the retracement zone of swing s→e from bar `from` (its confirmation) to asOf. Depth of a bar =
 * (e − bar extreme toward s)/(e − s). TESTED: reaches the 38.2–61.8% band and closes no deeper than 78.6%.
 * WEAKENED: a close deeper than 78.6%. INVALIDATED: a close beyond the swing start (100%) by more than tol.
 * EXPIRED: price exceeds the swing end (0%) by more than tol — the swing extended, a new leg replaces it.
 */
export function fibZoneLifecycle(bars: readonly OBar[], s: Pivot, e: Pivot, from: number, asOf: number, tol: number): FibLife {
  const amp = e.price - s.price, up = amp > 0;
  const depthOf = (x: number) => (e.price - x) / amp;
  let deepest = 0;
  for (let i = e.i + 1; i <= from; i++) deepest = Math.max(deepest, depthOf(up ? bars[i].l : bars[i].h));
  const events: LifecycleEvent[] = [ev(bars, "CONFIRMED", from, "swing end confirmed as a pivot")];
  let state = "confirmed", inZone = false, tests = 0;
  for (let i = from + 1; i <= asOf; i++) {
    const b = bars[i], reach = depthOf(up ? b.l : b.h), dc = depthOf(b.c);
    deepest = Math.max(deepest, reach);
    if (up ? b.h > e.price + tol : b.l < e.price - tol) { events.push(ev(bars, "EXPIRED", i, "price exceeded the swing end; the swing extended")); state = "expired"; break; }
    if (dc > 1 + tol / Math.abs(amp)) { events.push(ev(bars, "INVALIDATED", i, "close beyond the swing start (100%)")); state = "invalidated"; break; }
    if (dc > 0.786 && state !== "weakened") { events.push(ev(bars, "WEAKENED", i, "close deeper than 78.6%")); state = "weakened"; continue; }
    const hit = reach >= 0.382 && dc <= 0.786;
    if (hit && !inZone && tests < 8) { events.push(ev(bars, "TESTED", i, "reached the 38.2–61.8% band and held")); state = "tested"; tests++; }
    inZone = hit;
  }
  return { events, state, deepest: r4(deepest) };
}

// ---------------------------------------------------------------- 12. automatic retracement
export function autoFibRetracement(bars: readonly OBar[], asOf: number, o: FibOpts = {}): Result<AutoResult> {
  const zz = zigzag(bars, asOf, o);
  if (zz.length < 2) return unavailable(["pattern"], "none", "No confirmed swing of at least the minimum size in the available history");
  const s = zz[zz.length - 2], e = zz[zz.length - 1], from = known(s, e), tol = 0.1 * atrAt(bars, asOf);
  const life = fibZoneLifecycle(bars, s, e, from, asOf, tol);
  const d = retracementDrawing(bars, s, e, MODULE_COLORS.XDraw, `Auto Fib · ${e.price > s.price ? "up" : "down"} swing · ${life.state}`);
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `fib-r-${bars[s.i].t}-${bars[e.i].t}`, module: "XDraw", bars, asOf, formation: e.i, confirmation: from, drawings: [d],
      methodology: `Last swing of an alternating pivot sequence (pivots confirmed ${o.k ?? 3} bars later; legs ≥ ${o.minAtr ?? 2}×ATR(14)). Retracement = end − (end − start)·r. Lifecycle per methodology §4.`,
      evidence: [{ label: "swing start", value: s.price, time: bars[s.i].t }, { label: "swing end", value: e.price, time: bars[e.i].t }, { label: "deepest retracement", value: life.deepest }],
      invalidation: { rule: "close beyond the swing start (100%)", price: s.price, time: bars[s.i].t }, lifecycle: life.events,
    }),
    stats: { direction: e.price > s.price ? "up" : "down", amplitude: r4(Math.abs(e.price - s.price)), deepestRetracement: life.deepest, state: life.state },
  });
}

// ---------------------------------------------------------------- 13. automatic extension
export function autoFibExtension(bars: readonly OBar[], asOf: number, o: FibOpts = {}): Result<AutoResult> {
  const zz = zigzag(bars, asOf, o);
  if (zz.length < 3) return unavailable(["pattern"], "none", "Need three alternating confirmed swing pivots");
  const [A, B, Cp] = zz.slice(-3), from = known(A, B, Cp), move = B.price - A.price;
  const levels = fibExtensionLevels(A.price, B.price, Cp.price, EXT_LEVELS)!;
  const target1 = Cp.price + move, tol = 0.1 * atrAt(bars, asOf);
  const events: LifecycleEvent[] = [ev(bars, "CONFIRMED", from, "third pivot confirmed")];
  let reached = 0, state = "confirmed";
  for (let i = from + 1; i <= asOf; i++) {
    const b = bars[i], ext = ((move > 0 ? b.h : b.l) - Cp.price) / move;
    if (move > 0 ? b.c < Cp.price - tol : b.c > Cp.price + tol) { events.push(ev(bars, "INVALIDATED", i, "close beyond the projection origin C")); state = "invalidated"; break; }
    if (ext >= 1 && reached < 1) { events.push(ev(bars, "TESTED", i, "reached the 100% projection")); state = "tested"; }
    reached = Math.max(reached, ext);
  }
  const d: DrawingSpec = { type: "fib-extension", points: [A, B, Cp].map((p) => ({ time: bars[p.i].t, price: p.price })), style: { color: MODULE_COLORS.XDraw, lineStyle: "dashed", levels: [...EXT_LEVELS] }, text: `Auto Fib extension · ${state}` };
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `fib-x-${bars[A.i].t}-${bars[Cp.i].t}`, module: "XDraw", bars, asOf, formation: Cp.i, confirmation: from, drawings: [d],
      methodology: "Projection of swing A→B from C (the last three alternating confirmed pivots): C + (B − A)·r. Projections are reference levels, not targets or forecasts.",
      evidence: [{ label: "A", value: A.price, time: bars[A.i].t }, { label: "B", value: B.price, time: bars[B.i].t }, { label: "C", value: Cp.price, time: bars[Cp.i].t }, { label: "max extension reached", value: r4(reached) }],
      invalidation: { rule: "close beyond C against the projection", price: Cp.price, time: bars[Cp.i].t }, lifecycle: events,
    }),
    stats: { target100: r4(target1), target1618: r4(levels.find((l) => l.level === 1.618)!.price), maxExtensionReached: r4(reached), state },
  });
}

// ---------------------------------------------------------------- 14. multi-timeframe confluence
export function mtfFibConfluence(bars: readonly OBar[], asOf: number, o: FibOpts & { factor?: number; tolAtr?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const factor = o.factor ?? 5;
  const base = zigzag(bars, asOf, o);
  const { bars: htf, map } = resample(bars, asOf, factor);
  if (base.length < 2 || htf.length < 30) return unavailable(["history"], "none", `Need a confirmed swing on both the chart and the ${factor}× timeframe`);
  const hz = zigzag(htf, htf.length - 1, { k: 2, minAtr: o.minAtr ?? 2 });
  if (hz.length < 2) return unavailable(["pattern"], "none", `No confirmed ${factor}× swing`);
  const [bs, be] = base.slice(-2), [hs, he] = hz.slice(-2), tol = (o.tolAtr ?? 0.25) * atrAt(bars, asOf);
  const bl = retr(bs, be, ZONE_RATIOS), hl = retr(hs, he, ZONE_RATIOS);
  const hits: { lo: number; hi: number; a: number; b: number }[] = [];
  for (const x of bl) for (const y of hl) if (Math.abs(x.price - y.price) <= tol) hits.push({ lo: Math.min(x.price, y.price), hi: Math.max(x.price, y.price), a: x.level, b: y.level });
  const confirm = Math.max(known(bs, be), map[known(hs, he)].end);
  const drawings = hits.map((h) => autoZone(bars, confirm, h.lo - tol / 2, h.hi + tol / 2, MODULE_COLORS.XDraw, `Fib confluence · chart ${(h.a * 100).toFixed(1)}% · ${factor}× ${(h.b * 100).toFixed(1)}%`, asOf));
  if (!drawings.length) drawings.push(autoLabel(bars, asOf, bars[asOf].c, SEMANTIC_COLORS.unavailable, "No multi-timeframe Fibonacci confluence"));
  return ok({
    drawings,
    overlay: overlay({
      id: `fib-mtf-${bars[confirm].t}`, module: "XDraw", bars, asOf, formation: be.i, confirmation: confirm, drawings,
      methodology: `Retracement levels (${ZONE_RATIOS.join(", ")}) of the last confirmed chart swing and of the last confirmed ${factor}× swing (completed groups only); a confluence is a pair within ${o.tolAtr ?? 0.25}×ATR(14).`,
      evidence: hits.map((h) => ({ label: `chart ${h.a} / ${factor}× ${h.b}`, value: r4((h.lo + h.hi) / 2) })),
      invalidation: { rule: "recomputed when either swing changes" }, lifecycle: [ev(bars, "CONFIRMED", confirm, "both swings confirmed")],
    }),
    stats: { confluences: hits.length, factor },
  });
}

// ---------------------------------------------------------------- 15. cluster zones
export type FibCluster = { lo: number; hi: number; members: { price: number; label: string; leg: number; ratio: number }[]; confirmedAt: number };
export function fibClusters(bars: readonly OBar[], asOf: number, o: FibOpts & { legs?: number; tolAtr?: number; minMembers?: number } = {}): FibCluster[] {
  const zz = zigzag(bars, asOf, o), legs = Math.min(o.legs ?? 6, zz.length - 1);
  if (legs < 2) return [];
  const atr = atrAt(bars, asOf), tol = (o.tolAtr ?? 0.3) * atr;
  const pts: (FibCluster["members"][number] & { at: number })[] = [];
  for (let j = zz.length - 1 - legs; j < zz.length - 1; j++) {
    const s = zz[j], e = zz[j + 1];
    for (const l of retr(s, e, ZONE_RATIOS)) pts.push({ price: l.price, label: `leg ${j} ${(l.level * 100).toFixed(1)}%`, leg: j, ratio: l.level, at: known(s, e) });
    if (j >= 1) {
      const A = zz[j - 1];
      for (const l of fibExtensionLevels(A.price, s.price, e.price, [1, 1.272, 1.618])!) pts.push({ price: l.price, label: `ext ${j} ${(l.level * 100).toFixed(1)}%`, leg: j, ratio: l.level, at: known(A, s, e) });
    }
  }
  pts.sort((a, b) => a.price - b.price);
  const out: FibCluster[] = [];
  let cur: typeof pts = [];
  const flush = () => {
    if (cur.length >= (o.minMembers ?? 3) && new Set(cur.map((m) => m.leg)).size >= 2) {
      let lo = cur[0].price, hi = cur[cur.length - 1].price;
      if (hi - lo < 0.2 * atr) { const m = (hi + lo) / 2; lo = m - 0.1 * atr; hi = m + 0.1 * atr; }
      out.push({ lo, hi, members: cur.map(({ price, label, leg, ratio }) => ({ price, label, leg, ratio })), confirmedAt: Math.max(...cur.map((m) => m.at)) });
    }
    cur = [];
  };
  for (const p of pts) {
    if (cur.length && p.price - cur[cur.length - 1].price > tol) flush();
    cur.push(p);
  }
  flush();
  const close = bars[asOf].c;
  return out.sort((a, b) => b.members.length - a.members.length || Math.abs((a.lo + a.hi) / 2 - close) - Math.abs((b.lo + b.hi) / 2 - close)).slice(0, 5);
}
function clusterResult(bars: readonly OBar[], asOf: number, zones: (FibCluster & { note?: string; color?: string })[], id: string, methodology: string, stats: AutoResult["stats"]): Result<AutoResult> {
  if (!zones.length) return unavailable(["pattern"], "none", "No Fibonacci cluster with ≥ 3 levels from ≥ 2 swings");
  const confirm = Math.max(...zones.map((z) => z.confirmedAt));
  const drawings = zones.map((z) => autoZone(bars, z.confirmedAt, z.lo, z.hi, z.color ?? MODULE_COLORS.XDraw, `Fib cluster · ${z.members.length} levels${z.note ? ` · ${z.note}` : ""}`, asOf));
  return ok({
    drawings,
    overlay: overlay({
      id: `${id}-${bars[confirm].t}`, module: "XDraw", bars, asOf, formation: Math.min(...zones.map((z) => z.confirmedAt)), confirmation: confirm, drawings, methodology,
      evidence: zones.map((z) => ({ label: z.members.map((m) => m.label).join(", ").slice(0, 120), value: r4((z.lo + z.hi) / 2) })),
      invalidation: { rule: "a close through the zone by more than its width" }, lifecycle: [ev(bars, "CONFIRMED", confirm, "contributing swings confirmed")],
    }),
    stats,
  });
}
export function fibClusterZones(bars: readonly OBar[], asOf: number, o: FibOpts = {}): Result<AutoResult> {
  const zs = fibClusters(bars, asOf, o);
  return clusterResult(bars, asOf, zs, "fib-cluster", "Retracements (38.2–78.6%) of the last 6 confirmed swings and extensions (100–161.8%) of the last swing triples, clustered within 0.3×ATR(14); a zone needs ≥ 3 levels from ≥ 2 swings. Ranked by member count, then distance to the last close.", { zones: zs.length });
}

// ---------------------------------------------------------------- 16. volume-confirmed zones
/** OHLCV-derived volume in [lo, hi]: each bar's volume spread uniformly over its range (an approximation, not a tick profile). */
export function volumeInRange(bars: readonly OBar[], from: number, to: number, lo: number, hi: number): number {
  let v = 0;
  for (let i = from; i <= to; i++) {
    const b = bars[i], vol = b.v ?? 0;
    if (!(vol > 0)) continue;
    if (b.h === b.l) { if (b.c >= lo && b.c <= hi) v += vol; continue; }
    const ov = Math.max(0, Math.min(hi, b.h) - Math.max(lo, b.l));
    v += (vol * ov) / (b.h - b.l);
  }
  return v;
}
export function volumeConfirmedFibZones(bars: readonly OBar[], asOf: number, o: FibOpts & { lookback?: number; ratio?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const from = Math.max(0, asOf - (o.lookback ?? 300) + 1);
  const w = bars.slice(from, asOf + 1);
  if (w.filter((b) => (b.v ?? 0) > 0).length < 0.8 * w.length) return unavailable(["volume"], "data", "Volume is missing on more than 20% of the look-back (index or derived series)");
  const zs = fibClusters(bars, asOf, o);
  const lo = Math.min(...w.map((b) => b.l)), hi = Math.max(...w.map((b) => b.h)), bins = 40, step = (hi - lo) / bins || 1;
  const dens: number[] = [];
  for (let k = 0; k < bins; k++) dens.push(volumeInRange(bars, from, asOf, lo + k * step, lo + (k + 1) * step) / step);
  const med = [...dens].sort((a, b) => a - b)[bins >> 1] || 1, need = o.ratio ?? 1.5;
  const rated = zs.map((z) => {
    const d = volumeInRange(bars, from, asOf, z.lo, z.hi) / (z.hi - z.lo || step), x = d / med;
    return { ...z, x, note: `volume ${x.toFixed(2)}× median${x >= need ? " · confirmed" : ""}`, color: x >= need ? MODULE_COLORS.XVolume : SEMANTIC_COLORS.unavailable };
  });
  return clusterResult(bars, asOf, rated, "fib-vol", `Fibonacci cluster zones (tool 15) rated by OHLCV-derived volume at price over ${w.length} bars (each bar's volume spread uniformly over its high–low range; not a tick volume profile). Confirmed when the zone's volume density is ≥ ${need}× the median of 40 equal price bins.`, { zones: rated.length, confirmed: rated.filter((z) => z.x >= need).length });
}

// ---------------------------------------------------------------- 17. OI-confirmed zones
export const oiReading = (dir: number, dOi: number, min: number) => (dOi >= min ? (dir > 0 ? "long build-up" : "short build-up") : dOi <= -min ? (dir > 0 ? "short covering" : "long unwinding") : "no material OI change");
export function oiConfirmedFib(bars: readonly OBar[], asOf: number, o: FibOpts & { minOiChangePct?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  if (bars.slice(0, asOf + 1).filter((b) => (b.oi ?? 0) > 0).length < 0.8 * (asOf + 1)) return unavailable(["oi"], "data", "Open Interest is not available on this series (cash equities and indices have none; use a futures or options contract)");
  const zz = zigzag(bars, asOf, o);
  if (zz.length < 2) return unavailable(["pattern"], "none", "No confirmed swing");
  const [s, e] = zz.slice(-2), min = o.minOiChangePct ?? 2, dir = Math.sign(e.price - s.price);
  const oi = (i: number) => bars[i].oi!;
  const legOi = ((oi(e.i) - oi(s.i)) / oi(s.i)) * 100, pbOi = ((oi(asOf) - oi(e.i)) / oi(e.i)) * 100;
  const legR = oiReading(dir, legOi, min), pbR = asOf > e.i ? oiReading(-dir, pbOi, min) : "no pullback yet";
  const confirmed = /build-up/.test(legR) && /covering|unwinding/.test(pbR);
  const d = retracementDrawing(bars, s, e, confirmed ? MODULE_COLORS.XInterest : SEMANTIC_COLORS.unavailable, `OI · swing ${legR} · pullback ${pbR}`);
  const from = known(s, e);
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `fib-oi-${bars[e.i].t}`, module: "XInterest", bars, asOf, formation: e.i, confirmation: from, drawings: [d],
      methodology: `Retracement of the last confirmed swing, with the conventional build-up reading of the OI change over the swing and over the pullback since (|ΔOI| ≥ ${min}%). Marked confirmed when the swing was a build-up and the pullback is covering/unwinding (positions closed rather than opened against the swing). Describes participation, not dealer positioning.`,
      evidence: [{ label: "swing OI change %", value: r4(legOi) }, { label: "pullback OI change %", value: r4(pbOi) }, { label: "swing reading", value: legR }, { label: "pullback reading", value: pbR }],
      invalidation: { rule: "close beyond the swing start", price: s.price }, lifecycle: [ev(bars, "CONFIRMED", from, "swing confirmed")],
    }),
    stats: { swingReading: legR, pullbackReading: pbR, oiConfirmed: confirmed },
  });
}

// ---------------------------------------------------------------- 18. VWAP-Fibonacci confluence
export function vwapFibConfluence(bars: readonly OBar[], asOf: number, o: FibOpts & { tolAtr?: number } = {}): Result<AutoResult> {
  const zz = zigzag(bars, asOf, o);
  if (zz.length < 2) return unavailable(["pattern"], "none", "No confirmed swing");
  const [s, e] = zz.slice(-2);
  let pv = 0, vv = 0, have = 0;
  for (let i = s.i; i <= asOf; i++) { const v = bars[i].v ?? 0; if (v > 0) have++; pv += ((bars[i].h + bars[i].l + bars[i].c) / 3) * v; vv += v; }
  if (have < 0.8 * (asOf - s.i + 1) || vv <= 0) return unavailable(["volume"], "data", "Volume is missing on more than 20% of the bars since the swing start");
  const avwap = pv / vv, tol = (o.tolAtr ?? 0.25) * atrAt(bars, asOf), from = known(s, e);
  const near = retr(s, e, [0.236, ...ZONE_RATIOS]).filter((l) => Math.abs(l.price - avwap) <= tol);
  const d = retracementDrawing(bars, s, e, near.length ? MODULE_COLORS.XVolume : MODULE_COLORS.XDraw, near.length ? `VWAP-Fib confluence at ${near.map((l) => `${(l.level * 100).toFixed(1)}%`).join(", ")}` : "No VWAP-Fib confluence");
  const v: DrawingSpec = { type: "horizontal-ray", points: [{ time: bars[asOf].t, price: avwap }], style: { color: MODULE_COLORS.XVolume, lineStyle: "dotted" }, text: "VWAP anchored at swing start" };
  return ok({
    drawings: [d, v],
    overlay: overlay({
      id: `fib-vwap-${bars[e.i].t}`, module: "XVolume", bars, asOf, formation: e.i, confirmation: Math.max(from, asOf), drawings: [d, v],
      methodology: `VWAP anchored at the last swing's start (Σ typical price·volume / Σ volume up to the last bar) compared with that swing's retracement levels; confluence when within ${o.tolAtr ?? 0.25}×ATR(14).`,
      evidence: [{ label: "anchored VWAP", value: r4(avwap) }, ...near.map((l) => ({ label: `level ${l.level}`, value: r4(l.price) }))],
      invalidation: { rule: "recomputed on every new bar" }, lifecycle: [ev(bars, "CONFIRMED", Math.max(from, asOf), "swing confirmed; VWAP to the last bar")],
    }),
    stats: { avwap: r4(avwap), confluence: near.length > 0, levels: near.map((l) => l.level).join(",") },
  });
}

// ---------------------------------------------------------------- 19 / 20. liquidity and gamma
export const liquidityFib = (): Result<AutoResult> => unavailable(["depth"], "B.40", "Needs verified historical order-book depth; displayed book quantity is not executed volume");
export function gammaFib(bars: readonly OBar[], asOf: number, chain?: ChainInput, o: FibOpts & { tolAtr?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const gate = chainGate(bars, asOf, chain);
  if (gate) return gate;
  const zz = zigzag(bars, asOf, o);
  if (zz.length < 2) return unavailable(["pattern"], "none", "No confirmed swing");
  const [s, e] = zz.slice(-2), tol = (o.tolAtr ?? 0.5) * atrAt(bars, asOf), from = known(s, e);
  const levels = retr(s, e, ZONE_RATIOS), { top, total } = unsignedGex(chain!);
  const hits = top.flatMap((g) => levels.filter((l) => Math.abs(l.price - g.strike) <= tol).map((l) => ({ ...g, level: l.level })));
  const d = retracementDrawing(bars, s, e, MODULE_COLORS.XGamma, hits.length ? "Gamma-Fib confluence" : "No gamma-Fib confluence");
  const lines: DrawingSpec[] = hits.map((h) => ({ type: "horizontal-line", points: [{ time: bars[asOf].t, price: h.strike }], style: { color: MODULE_COLORS.XGamma, lineStyle: "dotted" }, text: `Unsigned gamma ${((h.gex / (total || 1)) * 100).toFixed(0)}% · near ${(h.level * 100).toFixed(1)}%` }));
  return ok({
    drawings: [d, ...lines],
    overlay: overlay({
      id: `fib-gex-${bars[e.i].t}`, module: "XGamma", bars, asOf, formation: e.i, confirmation: Math.max(from, asOf), drawings: [d, ...lines], quality: chain!.provenance.quality,
      methodology: `Retracement levels of the last confirmed swing compared with the 3 strikes of largest unsigned OI-weighted gamma (Γ·OI·lot·S²·1%) within ${o.tolAtr ?? 0.5}×ATR(14). Unsigned: no dealer positioning or direction is implied.`,
      evidence: hits.map((h) => ({ label: `strike ${h.strike} ~ ${h.level}`, value: r4(h.gex / (total || 1)) })),
      invalidation: { rule: "recomputed with each chain snapshot" }, lifecycle: [ev(bars, "CONFIRMED", Math.max(from, asOf), "swing confirmed; chain snapshot")],
    }),
    stats: { confluence: hits.length > 0 },
  });
}

// ---------------------------------------------------------------- 21. statistical outcome analysis
/** Wilson score 95% interval for a proportion (describes uncertainty of a past frequency, not a forecast). */
export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (!n) return [0, 1];
  const p = k / n, d = 1 + (z * z) / n, c = (p + (z * z) / (2 * n)) / d, h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
export const OUTCOME_BANDS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const CONTROL_RATIOS = [0.3, 0.45, 0.55, 0.7];
/**
 * Empirical retracement depths of this chart's own resolved swings: depth_k = |next leg| / |leg k|. Compares the
 * share of depths within ±δ of the Fibonacci ratios 38.2/50/61.8/78.6% with the share within ±δ of non-Fibonacci
 * control ratios of equal total width. A swing counts only when the pivot ending its pullback is followed by a
 * further confirmed pivot (so the pullback cannot still deepen).
 */
export function fibOutcomeStats(bars: readonly OBar[], asOf: number, o: FibOpts & { delta?: number; minSwings?: number } = {}) {
  const zz = zigzag(bars, asOf, o), delta = o.delta ?? 0.025, depths: number[] = [];
  for (let k = 0; k + 3 < zz.length; k++) depths.push(Math.abs(zz[k + 2].price - zz[k + 1].price) / Math.abs(zz[k + 1].price - zz[k].price));
  const near = (rs: number[]) => depths.filter((d) => rs.some((r) => Math.abs(d - r) <= delta)).length;
  const fib = near(ZONE_RATIOS), ctl = near(CONTROL_RATIOS), n = depths.length;
  const hist = OUTCOME_BANDS.map((lo, j) => ({ band: j + 1 < OUTCOME_BANDS.length ? `${lo}–${OUTCOME_BANDS[j + 1]}` : "> 1", count: depths.filter((d) => d >= lo && (j + 1 < OUTCOME_BANDS.length ? d < OUTCOME_BANDS[j + 1] : true)).length }));
  return { n, depths, fibNear: fib, controlNear: ctl, fibShare: n ? fib / n : 0, controlShare: n ? ctl / n : 0, fibCI: wilson(fib, n), controlCI: wilson(ctl, n), histogram: hist, delta };
}
export function fibOutcomeAnalysis(bars: readonly OBar[], asOf: number, o: FibOpts & { delta?: number; minSwings?: number } = {}): Result<AutoResult> {
  const st = fibOutcomeStats(bars, asOf, o), need = o.minSwings ?? 20;
  if (st.n < need) return unavailable(["history"], "none", `Need at least ${need} resolved swings on this chart; found ${st.n}`);
  const pc = (x: number) => `${(x * 100).toFixed(0)}%`;
  const overlap = st.fibCI[0] <= st.controlCI[1] && st.controlCI[0] <= st.fibCI[1];
  const text = `Fib-near ${pc(st.fibShare)} (${pc(st.fibCI[0])}–${pc(st.fibCI[1])}) vs control ${pc(st.controlShare)} (${pc(st.controlCI[0])}–${pc(st.controlCI[1])}) · n=${st.n} swings${overlap ? " · no detectable difference" : ""}`;
  const d = autoLabel(bars, asOf, bars[asOf].c, MODULE_COLORS.XDraw, text);
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `fib-stats-${bars[asOf].t}`, module: "XDraw", bars, asOf, formation: asOf, confirmation: asOf, drawings: [d],
      methodology: `Historical frequencies on this chart only: pullback depth of each resolved swing (|next leg| / |leg|); share within ±${st.delta} of 38.2/50/61.8/78.6% versus within ±${st.delta} of control ratios 30/45/55/70% (equal width), with Wilson 95% intervals on the past frequencies. A description of past swings, not a forecast; overlapping intervals mean no detectable Fibonacci effect in this sample.`,
      evidence: [{ label: "resolved swings", value: st.n }, { label: "near Fibonacci ratios", value: st.fibNear }, { label: "near control ratios", value: st.controlNear }, ...st.histogram.map((h) => ({ label: `depth ${h.band}`, value: h.count }))],
      invalidation: { rule: "recomputed on every new bar" }, lifecycle: [ev(bars, "CONFIRMED", asOf, "resolved swings up to the last bar")],
    }),
    stats: { swings: st.n, fibShare: r4(st.fibShare), controlShare: r4(st.controlShare), detectableDifference: !overlap },
  });
}

// ---------------------------------------------------------------- 22. zone lifecycle across recent swings
export function fibLifecycleZones(bars: readonly OBar[], asOf: number, o: FibOpts & { legs?: number } = {}): Result<AutoResult> {
  const zz = zigzag(bars, asOf, o), legs = Math.min(o.legs ?? 4, zz.length - 1);
  if (legs < 1) return unavailable(["pattern"], "none", "No confirmed swing");
  const tol = 0.1 * atrAt(bars, asOf), drawings: DrawingSpec[] = [], events: LifecycleEvent[][] = [], states: string[] = [];
  for (let j = zz.length - 1 - legs; j < zz.length - 1; j++) {
    const s = zz[j], e = zz[j + 1], from = known(s, e), life = fibZoneLifecycle(bars, s, e, from, asOf, tol);
    const [a, b] = retr(s, e, GOLDEN).map((l) => l.price);
    drawings.push(autoZone(bars, from, Math.min(a, b), Math.max(a, b), life.state === "invalidated" || life.state === "expired" ? SEMANTIC_COLORS.unavailable : MODULE_COLORS.XDraw, `Fib 50–61.8% · ${life.state}`, asOf));
    events.push(life.events);
    states.push(life.state);
  }
  const last = zz[zz.length - 1], conf = known(zz[zz.length - 2], last);
  return ok({
    drawings,
    overlay: overlay({
      id: `fib-life-${bars[conf].t}`, module: "XDraw", bars, asOf, formation: zz[zz.length - 1 - legs].i, confirmation: conf, drawings,
      methodology: "Golden-zone (50–61.8%) retracement of each of the last confirmed swings, each with its own lifecycle (methodology §4). The overlay lifecycle is the latest swing's.",
      evidence: states.map((s, k) => ({ label: `swing ${k + 1}`, value: s })),
      invalidation: { rule: "per swing: close beyond its start" }, lifecycle: events[events.length - 1],
    }),
    stats: { swings: legs, states: states.join(",") },
  });
}

// ---------------------------------------------------------------- integration contracts
/** XSmart Zones provider: Fibonacci cluster zones and the latest golden zone, with provenance and lifecycle. */
export const FIB_ZONE_PROVIDER: SmartZoneProvider = {
  id: "xdraw.fibonacci",
  zones(bars, asOf) {
    const b = bars as readonly OBar[];
    const out: SmartZone[] = fibClusters(b, asOf).map((z, k) => ({
      id: `fibc-${b[z.confirmedAt].t}-${k}`, kind: "fibonacci-cluster", low: z.lo, high: z.hi, instrument: "chart", timeframe: "chart",
      source: { module: "XDraw", tool: "auto-fib-cluster", calculationVersion: CALC_VERSION }, formationTime: b[z.confirmedAt].t, confirmationTime: b[z.confirmedAt].t,
      lifecycle: [ev(b, "CONFIRMED", z.confirmedAt, "contributing swings confirmed")], evidence: [{ label: "members", value: z.members.length }], score: null,
      members: z.members.map((m) => ({ ratio: m.ratio, price: m.price, label: m.label })),
    }));
    const zz = zigzag(b, asOf);
    if (zz.length >= 2) {
      const [s, e] = zz.slice(-2), from = known(s, e), life = fibZoneLifecycle(b, s, e, from, asOf, 0.1 * atrAt(b, asOf));
      const [p, q] = retr(s, e, GOLDEN).map((l) => l.price);
      out.push({ id: `fibg-${b[e.i].t}`, kind: "fibonacci", low: Math.min(p, q), high: Math.max(p, q), instrument: "chart", timeframe: "chart", source: { module: "XDraw", tool: "auto-fib-retracement", calculationVersion: CALC_VERSION }, formationTime: b[e.i].t, confirmationTime: b[from].t, lifecycle: life.events, evidence: [{ label: "deepest retracement", value: life.deepest }], score: null, members: [{ ratio: 0.5, price: p, label: "50%" }, { ratio: 0.618, price: q, label: "61.8%" }] });
    }
    return out;
  },
};
/** XFrame level source: retracement levels of the latest confirmed swing. */
export const FIB_FRAME_SOURCE: FrameLevelSource = {
  id: "xdraw.fibonacci.levels",
  levels(bars, asOf) {
    const b = bars as readonly OBar[], zz = zigzag(b, asOf);
    if (zz.length < 2) return [];
    const [s, e] = zz.slice(-2), t = b[known(s, e)].t;
    return retr(s, e, FIB_RETRACEMENT).map((l): FrameLevel => ({ price: l.price, label: `${(l.level * 100).toFixed(1)}%`, kind: "fibonacci-retracement", timeframe: "chart", source: "auto-fib-retracement", time: t }));
  },
};
