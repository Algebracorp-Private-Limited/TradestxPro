/**
 * Automatic channel tools (B.05 tools 10, 15–18). Causal: each reads bars[0..asOf] only and records the bar at
 * which the channel became knowable. Data-dependent channels return explicit unavailable results.
 * Methodology: docs/project/XCHART_CHANNEL_METHODOLOGY.md.
 */
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import type { LifecycleEvent } from "../contracts/overlay.ts";
import { ok, unavailable, type Result } from "../contracts/provenance.ts";
import { MODULE_COLORS, SEMANTIC_COLORS } from "../tokens.ts";
import { channelLifecycle, containment, fitChannel, fitOn, type Channel } from "./channel.ts";
import { atrAt, checkAsOf, ev, overlay, type AutoResult, type OBar } from "./core.ts";
import { chainGate, resample, unsignedGex, type ChainInput } from "./trend.ts";

const r4 = (x: number) => +x.toFixed(4);

/** Lifecycle after confirmation: touches → TESTED, first confirmed breakout/breakdown → INVALIDATED (as a range). */
function lifeOf(bars: readonly OBar[], ch: Channel, confirmIdx: number, asOf: number, tol: number) {
  const life = channelLifecycle(bars, ch, confirmIdx, asOf, tol, 1);
  const events: LifecycleEvent[] = [ev(bars, "CONFIRMED", confirmIdx, "channel fitted on completed bars")];
  const brk = life.breakoutAt ?? life.breakdownAt;
  const touches = [...life.touchesUpper, ...life.touchesLower].filter((i) => brk === null || i < brk).sort((a, b) => a - b).slice(-12);
  for (const i of touches) events.push(ev(bars, "TESTED", i, life.touchesUpper.includes(i) ? "reached the upper boundary and closed inside" : "reached the lower boundary and closed inside"));
  if (brk !== null) events.push(ev(bars, "INVALIDATED", brk, `${life.breakoutAt !== null ? "breakout: close above the upper" : "breakdown: close below the lower"} boundary by more than ${tol.toFixed(4)}`));
  const state = brk === null ? "inside" : life.failAt !== null ? "failed break" : life.retestAt !== null ? `${life.breakoutAt !== null ? "breakout" : "breakdown"} retested` : life.breakoutAt !== null ? "breakout" : "breakdown";
  return { life, events, state };
}

export function regressionDrawing(bars: readonly OBar[], ch: Channel, k: number, color: string, text: string): DrawingSpec {
  return { type: "regression-channel", points: [{ time: bars[ch.from].t, price: ch.mid(ch.from) }, { time: bars[ch.to].t, price: ch.mid(ch.to) }], style: { color, multiplier: k, extendRight: true, fillOpacity: 0.06, lineStyle: "dashed" }, text };
}

/** 10. OI-confirmed channel: regression channel plus the conventional build-up reading of the OI change over its window. */
export function oiConfirmedChannel(bars: readonly OBar[], asOf: number, o: { window?: number; multiplier?: number; minOiChangePct?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const from = Math.max(0, asOf - (o.window ?? 100) + 1), k = o.multiplier ?? 2, min = o.minOiChangePct ?? 2;
  const w = bars.slice(from, asOf + 1);
  if (w.filter((b) => Number.isFinite(b.oi) && (b.oi as number) > 0).length < 0.8 * w.length) return unavailable(["oi"], "data", "Open Interest is not available on this series (cash equities and indices have none; use a futures or options contract)");
  const r = fitOn("regression", bars, from, asOf, { multiplier: k });
  if (r.status !== "ok") return r;
  const ch = r.value, slope = ch.stats.slopePerBar as number;
  const oiFirst = w.find((b) => (b.oi ?? 0) > 0)!.oi!, oiLast = [...w].reverse().find((b) => (b.oi ?? 0) > 0)!.oi!;
  const dOi = ((oiLast - oiFirst) / oiFirst) * 100;
  const reading = dOi >= min ? (slope > 0 ? "long build-up" : "short build-up") : dOi <= -min ? (slope > 0 ? "short covering" : "long unwinding") : "no material OI change";
  const confirmed = reading === "long build-up" || reading === "short build-up";
  const color = confirmed ? MODULE_COLORS.XInterest : SEMANTIC_COLORS.unavailable;
  const d = regressionDrawing(bars, ch, k, color, `OI ${confirmed ? "confirmed" : "not confirmed"} · ${reading}`);
  const fit = containment(bars, ch, from, asOf);
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `oi-channel-${bars[asOf].t}`, module: "XInterest", bars, asOf, formation: from, confirmation: asOf, drawings: [d],
      methodology: `Regression channel (OLS of close, ±${k} population σ) over ${w.length} bars; OI change first→last bar of the window ≥ ${min}% in magnitude read with the conventional build-up table (rising/falling channel × OI up/down). A reading of participation, not of dealer positioning.`,
      evidence: [{ label: "OI change %", value: r4(dOi), time: bars[asOf].t }, { label: "conventional reading", value: reading }, { label: "R²", value: ch.stats.r2 as number }],
      invalidation: { rule: "a close beyond either boundary (extended right)", price: r4(ch.mid(asOf)), time: bars[asOf].t },
      lifecycle: [ev(bars, "CONFIRMED", asOf, "fitted on completed bars")],
    }),
    stats: { slopePerBar: slope, r2: ch.stats.r2 as number, oiChangePct: r4(dOi), reading, oiConfirmed: confirmed, inSampleContainment: fit.share === null ? null : r4(fit.share) },
  });
}

/** 15. Multi-timeframe channel: regression channel on completed higher-timeframe groups, mapped onto the chart's bars. */
export function mtfChannel(bars: readonly OBar[], asOf: number, o: { factor?: number; groups?: number; multiplier?: number; tolAtr?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const factor = o.factor ?? 5, k = o.multiplier ?? 2;
  if (!Number.isInteger(factor) || factor < 2) throw new RangeError("factor must be an integer ≥ 2");
  const { bars: htf, map } = resample(bars, asOf, factor);
  if (htf.length < 12) return unavailable(["history"], "none", `Need at least 12 completed ${factor}× bars`);
  const g0 = Math.max(0, htf.length - (o.groups ?? 30)), g1 = htf.length - 1;
  const r = fitChannel("regression", htf.slice(g0), g0, { multiplier: k });
  if (r.status !== "ok") return r;
  const h = r.value, e0 = map[g0].end, e1 = map[g1].end;
  const g = (i: number) => g0 + (i - e0) / factor;
  const half = (h.upper(g0) - h.mid(g0));
  const ch: Channel = { ...h, method: "regression", from: e0, to: e1, definedFrom: e0, straight: true, mid: (i) => h.mid(g(i)), upper: (i) => h.mid(g(i)) + half, lower: (i) => h.mid(g(i)) - half };
  const tol = (o.tolAtr ?? 0.25) * atrAt(bars, asOf);
  const { events, state, life } = lifeOf(bars, ch, e1, asOf, tol);
  const d: DrawingSpec = {
    type: "parallel-channel",
    points: [{ time: bars[e0].t, price: ch.lower(e0) }, { time: bars[e1].t, price: ch.lower(e1) }, { time: bars[e1].t, price: ch.upper(e1) }],
    style: { color: MODULE_COLORS.XDraw, lineStyle: "dashed", extendRight: true, fillOpacity: 0.06, levels: [0.5] },
    text: `${factor}× channel ±${k}σ`,
  };
  const oos = containment(bars, ch, e1 + 1, asOf), ins = containment(bars, ch, e0, e1);
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `mtf-channel-${factor}-${bars[e1].t}`, module: "XDraw", bars, asOf, formation: e0, confirmation: e1, drawings: [d],
      methodology: `OLS of ${factor}× closes over the last ${g1 - g0 + 1} completed groups (the forming group is excluded) ±${k} population σ of HTF residuals, mapped to the last base bar of each group. Confirmed at the close of the last completed group. Lifecycle on base closes with tolerance ${o.tolAtr ?? 0.25}×ATR(14).`,
      evidence: [{ label: "HTF slope per group", value: h.stats.slopePerBar as number }, { label: "R²", value: h.stats.r2 as number }, { label: "in-sample containment", value: ins.share === null ? "n/a" : r4(ins.share) }],
      invalidation: { rule: "a close beyond either boundary by more than the tolerance", price: r4(ch.mid(asOf)), time: bars[asOf].t },
      lifecycle: events,
    }),
    stats: { factor, groups: g1 - g0 + 1, r2: h.stats.r2 as number, state, breakoutAt: life.breakoutAt === null ? null : bars[life.breakoutAt].t, outOfSampleContainment: oos.share === null ? null : r4(oos.share), outOfSampleBars: oos.n },
  });
}

/** 16. Liquidity channel — needs verified historical depth. */
export const liquidityChannel = (): Result<AutoResult> => unavailable(["depth"], "B.40", "Needs verified historical order-book depth; displayed book quantity is not executed volume, and no entitled depth feed is connected");
/** 17. Order-flow-confirmed channel — needs classified trades. */
export const orderFlowChannel = (): Result<AutoResult> => unavailable(["classified-trades"], "B.34", "Needs trade-by-trade data with aggressor side; quote snapshots and cumulative-volume changes are not trade events");

/** 18. Gamma-confluence channel: regression channel and the largest unsigned OI-weighted gamma strikes near its boundaries. */
export function gammaChannel(bars: readonly OBar[], asOf: number, chain?: ChainInput, o: { window?: number; multiplier?: number; nearAtr?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const gate = chainGate(bars, asOf, chain);
  if (gate) return gate;
  const from = Math.max(0, asOf - (o.window ?? 100) + 1), k = o.multiplier ?? 2;
  const r = fitOn("regression", bars, from, asOf, { multiplier: k });
  if (r.status !== "ok") return r;
  const ch = r.value, near = (o.nearAtr ?? 0.5) * atrAt(bars, asOf), up = ch.upper(asOf), lo = ch.lower(asOf);
  const { total, top } = unsignedGex(chain!);
  const hits = top.filter((s) => Math.abs(s.strike - up) <= near || Math.abs(s.strike - lo) <= near);
  const d = regressionDrawing(bars, ch, k, MODULE_COLORS.XGamma, hits.length ? "gamma confluence at a boundary" : "no gamma confluence");
  const lines: DrawingSpec[] = hits.map((s) => ({ type: "horizontal-line", points: [{ time: bars[asOf].t, price: s.strike }], style: { color: MODULE_COLORS.XGamma, lineStyle: "dotted" }, text: `Unsigned gamma ${((s.gex / (total || 1)) * 100).toFixed(0)}% of total` }));
  const res: AutoResult = {
    drawings: [d, ...lines],
    overlay: overlay({
      id: `gex-channel-${bars[asOf].t}`, module: "XGamma", bars, asOf, formation: from, confirmation: asOf, drawings: [d, ...lines], quality: chain!.provenance.quality,
      methodology: `Regression channel ±${k}σ over ${asOf - from + 1} bars; confluence when one of the 3 strikes with the largest unsigned OI-weighted gamma (Γ·OI·lot·S²·1%) lies within ${o.nearAtr ?? 0.5}×ATR of a boundary at the last bar. Unsigned aggregate: no dealer positioning or direction is implied.`,
      evidence: hits.map((s) => ({ label: `strike ${s.strike}`, value: r4(s.gex / (total || 1)) })),
      invalidation: { rule: "a close beyond either boundary", price: r4(ch.mid(asOf)), time: bars[asOf].t },
      lifecycle: [ev(bars, "CONFIRMED", asOf, "fitted on completed bars and the supplied chain snapshot")],
    }),
    stats: { confluence: hits.length > 0, strikes: hits.map((s) => s.strike).join(","), upper: r4(up), lower: r4(lo) },
  };
  return ok(res);
}
