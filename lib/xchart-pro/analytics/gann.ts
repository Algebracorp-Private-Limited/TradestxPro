/**
 * Automatic Gann tools (B.07 Gann tools 8, 9, 11, 12). Causal: bars[0..asOf] only; swings from the documented zigzag
 * of confirmed pivots. The price-to-time ratio is derived from the chart's own recent swings (median |Δprice| / |Δbars|
 * of the last legs), recorded in the evidence and stored on every emitted Gann drawing, so angles never depend on zoom.
 * Gann constructions are geometric reference techniques; nothing here forecasts or guarantees an outcome.
 * Methodology: docs/project/XCHART_PITCHFORK_GANN_METHODOLOGY.md §4, §6.
 */
import { FIB_RETRACEMENT, fibRetracementLevels } from "../../xchart-sdk/drawings/geometry.ts";
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import { ok, unavailable, type Result } from "../contracts/provenance.ts";
import { MODULE_COLORS } from "../tokens.ts";
import { GANN_EIGHTHS } from "../tools/gann.ts";
import { atrAt, autoZone, checkAsOf, ev, overlay, type AutoResult, type OBar, type Pivot } from "./core.ts";
import { zigzag, type FibOpts } from "./fib.ts";
import { resample } from "./trend.ts";

const r4 = (x: number) => +x.toFixed(4);
const known = (...ps: Pivot[]) => Math.max(...ps.map((p) => p.confirmedAt));

/** Price per bar of the chart's swings: median |Δp|/|Δi| of the last `legs` confirmed legs (null if fewer than 2 legs). */
export function swingRatio(zz: readonly Pivot[], legs = 6): number | null {
  const r: number[] = [];
  for (let j = Math.max(1, zz.length - legs); j < zz.length; j++) {
    const di = Math.abs(zz[j].i - zz[j - 1].i);
    if (di > 0) r.push(Math.abs(zz[j].price - zz[j - 1].price) / di);
  }
  if (r.length < 2) return null;
  r.sort((a, b) => a - b);
  return r.length % 2 ? r[r.length >> 1] : (r[r.length / 2 - 1] + r[r.length / 2]) / 2;
}
/** Price of a Gann angle `a` (×1×1) from pivot `p` at bar i: lows project upward, highs downward. */
export const anglePrice = (p: Pivot, ppb: number, a: number, i: number) => p.price + (p.kind === "low" ? 1 : -1) * a * ppb * (i - p.i);

function fanSpec(bars: readonly OBar[], p: Pivot, ppb: number, levels: number[], color: string, text: string): DrawingSpec {
  // Anchor 2 one bar later on the 1×1 sets direction; the stored ratio defines every angle.
  const j = Math.min(p.i + 1, p.confirmedAt);
  return { type: "gann-fan", points: [{ time: bars[p.i].t, price: p.price }, { time: bars[j].t, price: anglePrice(p, ppb, 1, j) }], style: { color, lineStyle: "dashed", pricePerBar: r4(ppb) || ppb, levels }, text };
}

// ---------------------------------------------------------------- 8. angle confluence
/**
 * 1×2, 1×1 and 2×1 angles from each of the last `pivots` confirmed pivots, evaluated at the last bar. Prices from
 * different pivots within `tolAtr`×ATR(14) form a confluence zone.
 */
export function gannAngleConfluence(bars: readonly OBar[], asOf: number, o: FibOpts & { pivots?: number; tolAtr?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const zz = zigzag(bars, asOf, o), ppb = swingRatio(zz);
  if (!ppb || zz.length < 3) return unavailable(["pattern"], "none", "Need at least three confirmed swing pivots");
  const ps = zz.slice(-(o.pivots ?? 4)), tol = (o.tolAtr ?? 0.25) * atrAt(bars, asOf), angles = [0.5, 1, 2];
  const pts = ps.flatMap((p, k) => angles.map((a) => ({ k, a, price: anglePrice(p, ppb, a, asOf) })));
  const zones: { lo: number; hi: number; members: typeof pts }[] = [];
  for (let x = 0; x < pts.length; x++) for (let y = x + 1; y < pts.length; y++) {
    const P = pts[x], Q = pts[y];
    if (P.k === Q.k || Math.abs(P.price - Q.price) > tol) continue;
    const z = zones.find((z) => Math.min(P.price, Q.price) <= z.hi + tol && Math.max(P.price, Q.price) >= z.lo - tol);
    if (z) { z.lo = Math.min(z.lo, P.price, Q.price); z.hi = Math.max(z.hi, P.price, Q.price); for (const m of [P, Q]) if (!z.members.includes(m)) z.members.push(m); }
    else zones.push({ lo: Math.min(P.price, Q.price), hi: Math.max(P.price, Q.price), members: [P, Q] });
  }
  const conf = Math.max(...ps.map((p) => p.confirmedAt));
  const fans = ps.map((p) => fanSpec(bars, p, ppb, angles, MODULE_COLORS.XDraw, `Gann ${p.kind === "low" ? "rising" : "falling"} angles`));
  const zd = zones.map((z) => autoZone(bars, asOf, z.lo - tol / 2, z.hi + tol / 2, MODULE_COLORS.XFrame, `Gann angle confluence · ${z.members.map((m) => `P${m.k + 1} ${m.a >= 1 ? `${m.a}×1` : "1×2"}`).join(", ")}`, asOf));
  const drawings = [...fans, ...zd];
  return ok({
    drawings,
    overlay: overlay({
      id: `gann-conf-${bars[asOf].t}`, module: "XDraw", bars, asOf, formation: ps[0].i, confirmation: Math.max(conf, asOf), drawings,
      methodology: `Gann 1×2, 1×1 and 2×1 angles (lows rising, highs falling) from the last ${ps.length} confirmed pivots, with 1×1 = ${r4(ppb)} price per bar (median |Δprice|/|Δbars| of the last 6 confirmed legs, stored on each fan). Angle prices at the last bar from different pivots within ${o.tolAtr ?? 0.25}×ATR(14) form a zone. Geometric reference, not a forecast.`,
      evidence: [{ label: "price per bar (1×1)", value: r4(ppb) }, ...zones.map((z) => ({ label: `zone ${r4(z.lo)}–${r4(z.hi)}`, value: z.members.length }))],
      invalidation: { rule: "recomputed on every new bar" }, lifecycle: [ev(bars, "CONFIRMED", Math.max(conf, asOf), "pivots confirmed; angles at the last bar")],
    }),
    stats: { pricePerBar: r4(ppb), zones: zones.length, confluence: zones.length > 0 },
  });
}

// ---------------------------------------------------------------- 9. time–price matrix
export const MATRIX_TIME = [0.5, 1, 1.5, 2];
/**
 * Last confirmed swing s→e (n bars, range R): time projections e + k·n (k in MATRIX_TIME) and the bar where time
 * squares the range (s + |R|/ppb); price levels in eighths of the swing. A matrix cell is "hit" when the bar at a
 * time projection (≤ the last bar) has a range containing a price level.
 */
export function gannTimePriceMatrix(bars: readonly OBar[], asOf: number, o: FibOpts = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const zz = zigzag(bars, asOf, o), ppb = swingRatio(zz);
  if (!ppb || zz.length < 3) return unavailable(["pattern"], "none", "Need at least three confirmed swing pivots");
  const [s, e] = zz.slice(-2), n = e.i - s.i, R = e.price - s.price, conf = known(s, e);
  const times = [...MATRIX_TIME.map((k) => ({ k: `${k}×`, bar: Math.round(e.i + k * n) })), { k: "squared", bar: Math.round(s.i + Math.abs(R) / ppb) }];
  const prices = GANN_EIGHTHS.map((q) => ({ q, price: s.price + q * R }));
  const hits: { k: string; bar: number; q: number; price: number }[] = [];
  for (const t of times) if (t.bar > conf && t.bar <= asOf) for (const p of prices) if (bars[t.bar].l <= p.price && bars[t.bar].h >= p.price) hits.push({ ...t, ...p });
  const pts = [{ time: bars[s.i].t, price: s.price }, { time: bars[e.i].t, price: e.price }];
  const tp: DrawingSpec = { type: "gann-time-projection", points: pts, style: { color: MODULE_COLORS.XDraw, lineStyle: "dashed", levels: [...MATRIX_TIME], pricePerBar: r4(ppb) || ppb }, text: "Gann time projections" };
  const pp: DrawingSpec = { type: "gann-price-projection", points: pts, style: { color: MODULE_COLORS.XDraw, lineStyle: "dotted", levels: [...GANN_EIGHTHS], pricePerBar: r4(ppb) || ppb }, text: "Gann price eighths" };
  const life = [ev(bars, "CONFIRMED", conf, "swing end confirmed")];
  let lastHit = -1;
  for (const h of hits) if (h.bar > lastHit && life.length < 9) { life.push(ev(bars, "TESTED", h.bar, `time ${h.k} met price ${h.q * 100}%`)); lastHit = h.bar; }
  return ok({
    drawings: [tp, pp],
    overlay: overlay({
      id: `gann-matrix-${bars[e.i].t}`, module: "XDraw", bars, asOf, formation: e.i, confirmation: conf, drawings: [tp, pp],
      methodology: `Time projections of the last confirmed swing (${n} bars) at ${MATRIX_TIME.join("/")}× its length and where time squares its range at ${r4(ppb)} price per bar (chart swing ratio); price levels in eighths. A hit is a projected bar (≤ the last bar) whose range contains a price level. Geometric reference, not a forecast.`,
      evidence: [{ label: "swing bars", value: n }, { label: "swing range", value: r4(R) }, { label: "price per bar", value: r4(ppb) }, ...times.map((t) => ({ label: `time ${t.k}`, value: t.bar <= asOf ? bars[t.bar].t : `bar +${t.bar - asOf}` })), ...hits.slice(0, 8).map((h) => ({ label: `hit ${h.k} × ${h.q}`, value: r4(h.price), time: bars[h.bar].t }))],
      invalidation: { rule: "superseded by the next confirmed swing" }, lifecycle: life,
    }),
    stats: { swingBars: n, pricePerBar: r4(ppb), hits: hits.length, nextTimeBar: times.find((t) => t.bar > asOf)?.bar ?? null },
  });
}

// ---------------------------------------------------------------- 11. multi-timeframe Gann
/** 1×1 angles from the last confirmed pivot on the chart and on completed `factor`-bar groups, compared at the last bar. */
export function mtfGann(bars: readonly OBar[], asOf: number, o: { factor?: number; tolAtr?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const factor = o.factor ?? 5, zz = zigzag(bars, asOf), ppb = swingRatio(zz);
  const { bars: htf, map } = resample(bars, asOf, factor);
  const hz = htf.length >= 10 ? zigzag(htf, htf.length - 1, { k: 2 }) : [], hppb = swingRatio(hz);
  if (!ppb || !hppb || zz.length < 3 || hz.length < 3) return unavailable(["pattern"], "none", "Need three confirmed pivots on the chart and on the higher timeframe");
  const hp = hz[hz.length - 1], g = map[hp.i], bi = hp.kind === "high" ? g.hiIdx : g.loIdx;
  const H: Pivot = { i: bi, price: hp.kind === "high" ? bars[bi].h : bars[bi].l, kind: hp.kind, confirmedAt: map[hp.confirmedAt].end };
  const P = zz[zz.length - 1], hBase = hppb / factor; // higher-timeframe ratio expressed per base bar
  const a = anglePrice(P, ppb, 1, asOf), b = anglePrice(H, hBase, 1, asOf), tol = (o.tolAtr ?? 0.5) * atrAt(bars, asOf);
  const confluence = Math.abs(a - b) <= tol, conf = Math.max(P.confirmedAt, H.confirmedAt, asOf);
  const drawings: DrawingSpec[] = [fanSpec(bars, P, ppb, [1], MODULE_COLORS.XDraw, "Chart 1×1"), fanSpec(bars, H, hBase, [1], MODULE_COLORS.XFrame, `${factor}× 1×1`)];
  if (confluence) drawings.push(autoZone(bars, asOf, Math.min(a, b) - tol / 2, Math.max(a, b) + tol / 2, MODULE_COLORS.XFrame, `Gann 1×1 confluence · chart and ${factor}×`, asOf));
  return ok({
    drawings,
    overlay: overlay({
      id: `gann-mtf-${bars[asOf].t}`, module: "XFrame", bars, asOf, formation: Math.min(P.i, H.i), confirmation: conf, drawings,
      methodology: `1×1 angle from the last confirmed chart pivot (ratio ${r4(ppb)}/bar from chart swings) and from the last confirmed pivot on completed ${factor}-bar groups (ratio ${r4(hppb)}/group = ${r4(hBase)}/bar), compared at the last bar within ${o.tolAtr ?? 0.5}×ATR(14). Forming groups are excluded.`,
      evidence: [{ label: "chart 1×1 at last bar", value: r4(a) }, { label: `${factor}× 1×1 at last bar`, value: r4(b) }, { label: "gap", value: r4(Math.abs(a - b)) }],
      invalidation: { rule: "recomputed on every new bar" }, lifecycle: [ev(bars, "CONFIRMED", conf, "both pivots confirmed")],
    }),
    stats: { chartAngle: r4(a), htfAngle: r4(b), confluence },
  });
}

// ---------------------------------------------------------------- 12. Gann–Fibonacci confluence
/**
 * Gann eighths of the previous confirmed swing compared with the Fibonacci retracement levels of the latest swing
 * (different swings, so agreement is not automatic). Pairs within `tolAtr`×ATR(14) form zones.
 */
export function gannFibConfluence(bars: readonly OBar[], asOf: number, o: FibOpts & { tolAtr?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const zz = zigzag(bars, asOf, o);
  if (zz.length < 3) return unavailable(["pattern"], "none", "Need at least three confirmed swing pivots");
  const [A, B, C] = zz.slice(-3), tol = (o.tolAtr ?? 0.25) * atrAt(bars, asOf), conf = known(A, B, C);
  const g = GANN_EIGHTHS.slice(1, -1).map((q) => ({ q, price: A.price + q * (B.price - A.price) }));
  const f = fibRetracementLevels(B.price, C.price, FIB_RETRACEMENT.filter((r) => r > 0 && r < 1))!;
  const hits = g.flatMap((x) => f.filter((y) => Math.abs(x.price - y.price) <= tol).map((y) => ({ q: x.q, r: y.level, lo: Math.min(x.price, y.price), hi: Math.max(x.price, y.price) })));
  const drawings = hits.map((h) => autoZone(bars, conf, h.lo - tol / 2, h.hi + tol / 2, MODULE_COLORS.XDraw, `Gann ${h.q * 8}/8 of prior swing ~ Fib ${(h.r * 100).toFixed(1)}% of last swing`, asOf));
  if (!drawings.length) return unavailable(["pattern"], "none", "No Gann eighth of the prior swing lies near a Fibonacci level of the last swing");
  return ok({
    drawings,
    overlay: overlay({
      id: `gann-fib-${bars[C.i].t}`, module: "XDraw", bars, asOf, formation: C.i, confirmation: conf, drawings,
      methodology: `Gann eighths (1/8 … 7/8) of the prior confirmed swing A→B against Fibonacci retracements (23.6–78.6%) of the latest swing B→C; pairs within ${o.tolAtr ?? 0.25}×ATR(14) are zones. Reference levels only.`,
      evidence: hits.map((h) => ({ label: `${h.q * 8}/8 ~ ${(h.r * 100).toFixed(1)}%`, value: r4((h.lo + h.hi) / 2) })),
      invalidation: { rule: "superseded by the next confirmed swing" }, lifecycle: [ev(bars, "CONFIRMED", conf, "three pivots confirmed")],
    }),
    stats: { zones: hits.length },
  });
}
