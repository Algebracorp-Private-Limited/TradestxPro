/**
 * XChart PRO channel tool pack (B.05), registered on the single SDK drawing engine. Two families:
 *  - geometric channels (flat top/bottom, disjoint): pure anchor geometry, like the SDK parallel channel;
 *  - anchored analytical channels: the two anchors select a window of bars; the band is computed from those bars
 *    only (lib/xchart-pro/analytics/channel.ts). Unlike the rolling Keltner/Donchian/VWAP indicators, an anchored
 *    channel is fixed to the chosen range and never reads bars after its right anchor.
 * Drawn as sampled polylines in price space, so channels are correct on log and percent scales.
 */
import { distToSegment, pointInPolygon, type P } from "../../xchart-sdk/drawings/geometry.ts";
import { toolKit, type ToolEnv, type ToolSpec } from "../../xchart-sdk/drawings/tools.ts";
import type { DrawingData } from "../../xchart-sdk/drawings/types.ts";
import type { Result } from "../contracts/provenance.ts";
import { fitChannel, type Channel, type ChannelMethod } from "../analytics/channel.ts";

const { line, label, fill, stroke, TOL } = toolKit;
const dashed = (d: DrawingData): DrawingData => ({ ...d, style: { ...d.style, lineStyle: "dashed" } });

// ---------------------------------------------------------------- geometric channels
function extendPair(env: ToolEnv, d: DrawingData, a: P, b: P): [P, P] {
  const l = a.x <= b.x ? a : b, r = a.x <= b.x ? b : a, k = (r.y - l.y) / (r.x - l.x || 1);
  return [d.style.extendLeft ? { x: 0, y: l.y - k * l.x } : l, d.style.extendRight ? { x: env.width, y: r.y + k * (env.width - r.x) } : r];
}
const yOn = (a: P, b: P, x: number) => (b.x === a.x ? a.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x));

function paintPair(env: ToolEnv, d: DrawingData, [a1, b1]: [P, P], [a2, b2]: [P, P]) {
  fill(env, d, () => {
    env.ctx.moveTo(a1.x, a1.y);
    env.ctx.lineTo(b1.x, b1.y);
    env.ctx.lineTo(b2.x, b2.y);
    env.ctx.lineTo(a2.x, a2.y);
    env.ctx.closePath();
  });
  line(env, d, a1, b1);
  line(env, d, a2, b2);
  for (const f of d.style.levels ?? [0.5]) {
    if (!(f > 0 && f < 1)) continue;
    stroke(env, dashed(d), () => {
      env.ctx.moveTo(a1.x + (a2.x - a1.x) * f, a1.y + (a2.y - a1.y) * f);
      env.ctx.lineTo(b1.x + (b2.x - b1.x) * f, b1.y + (b2.y - b1.y) * f);
    }, 1);
  }
  if (d.style.priceLabels) for (const q of [b1, b2]) label(env, d, env.fmt(env.priceOf(q.y)), q.x + 4, q.y - 3);
}
const hitPair = (p: P, [a1, b1]: [P, P], [a2, b2]: [P, P]) =>
  distToSegment(p, a1, b1) <= TOL || distToSegment(p, a2, b2) <= TOL || pointInPolygon(p, [a1, b1, b2, a2]);

/** 3. Flat top/bottom: a sloped boundary through anchors 1–2 and a horizontal boundary at anchor 3's price. */
function flatPairs(env: ToolEnv, d: DrawingData, a: P, b: P, c: P): [[P, P], [P, P]] {
  const s = extendPair(env, d, a, b);
  return [s, [{ x: s[0].x, y: c.y }, { x: s[1].x, y: c.y }]];
}
export const flatChannel: ToolSpec = {
  anchors: 3,
  render(env, [a, b, c], d) {
    const [s, f] = flatPairs(env, d, a, b, c);
    paintPair(env, d, s, f);
  },
  hit: (env, [a, b, c], p, d) => hitPair(p, ...flatPairs(env, d, a, b, c)),
};

/** 4. Disjoint: two independent (non-parallel) boundaries, anchors 1–2 and 3–4, over their common time span. */
function disjointPairs(env: ToolEnv, d: DrawingData, a: P, b: P, c: P, e: P): [[P, P], [P, P]] {
  const xl = d.style.extendLeft ? 0 : Math.min(a.x, b.x, c.x, e.x), xr = d.style.extendRight ? env.width : Math.max(a.x, b.x, c.x, e.x);
  const at = (p: P, q: P, x: number) => ({ x, y: yOn(p, q, x) });
  return [[at(a, b, xl), at(a, b, xr)], [at(c, e, xl), at(c, e, xr)]];
}
export const disjointChannel: ToolSpec = {
  anchors: 4,
  render(env, [a, b, c, e], d) {
    paintPair(env, d, ...disjointPairs(env, d, a, b, c, e));
  },
  hit: (env, [a, b, c, e], p, d) => hitPair(p, ...disjointPairs(env, d, a, b, c, e)),
};

// ---------------------------------------------------------------- anchored analytical channels
const cache = new Map<string, Result<Channel>>();
/** Fit for a drawing's anchored window; memoised on the window's identity so pointer-move redraws do not refit. */
export function channelFor(env: ToolEnv, d: DrawingData, method: ChannelMethod): Result<Channel> {
  const { from, bars } = env.ohlcv(d.points[0], d.points[1]);
  const last = bars[bars.length - 1];
  const key = [method, from, bars.length, d.style.multiplier, d.style.quantile, d.style.period, bars[0]?.c, last?.o, last?.h, last?.l, last?.c, last?.v].join("|");
  let r = cache.get(key);
  if (!r) {
    r = fitChannel(method, bars, from, { multiplier: d.style.multiplier, quantile: d.style.quantile, period: d.style.period });
    if (cache.size > 128) cache.delete(cache.keys().next().value as string);
    cache.set(key, r);
  }
  return r;
}

type Poly = { x: number[]; up: number[]; lo: number[]; md: number[]; lv: number[][]; ch: Channel };
function polylines(env: ToolEnv, d: DrawingData, ch: Channel): Poly {
  const x0 = env.xAt(0), dx = env.xAt(1) - x0 || 1, idxAt = (x: number) => (x - x0) / dx;
  let ia = ch.definedFrom, ib = ch.to;
  if (ch.straight && d.style.extendLeft) ia = Math.min(ia, idxAt(0));
  if (ch.straight && d.style.extendRight) ib = Math.max(ib, idxAt(env.width));
  const steps = ch.straight ? Math.min(300, Math.max(1, Math.ceil(ib - ia))) : Math.max(0, ib - ia);
  const out: Poly = { x: [], up: [], lo: [], md: [], lv: (d.style.levels ?? []).map(() => []), ch };
  for (let s = 0; s <= steps; s++) {
    const i = ch.straight ? ia + ((ib - ia) * s) / (steps || 1) : ia + s;
    const u = ch.upper(i), l = ch.lower(i), m = ch.mid(i);
    if (![u, l, m].every(Number.isFinite)) continue;
    out.x.push(env.xAt(i));
    out.up.push(env.yOf(u));
    out.lo.push(env.yOf(l));
    out.md.push(env.yOf(m));
    (d.style.levels ?? []).forEach((f, k) => out.lv[k].push(env.yOf(l + (u - l) * f)));
  }
  return out;
}
function polyPath(env: ToolEnv, xs: number[], ys: number[]) {
  xs.forEach((x, j) => (j ? env.ctx.lineTo(x, ys[j]) : env.ctx.moveTo(x, ys[j])));
}

function analytical(method: ChannelMethod): ToolSpec {
  return {
    anchors: 2,
    render(env, [a, b], d) {
      const r = channelFor(env, d, method);
      if (r.status !== "ok") {
        line(env, dashed(d), a, b);
        label(env, d, `Unavailable: ${r.reason}`.slice(0, 90), Math.min(a.x, b.x), Math.min(a.y, b.y) - 6);
        return;
      }
      const p = polylines(env, d, r.value);
      if (p.x.length < 2) return;
      fill(env, d, () => {
        polyPath(env, p.x, p.up);
        for (let j = p.x.length - 1; j >= 0; j--) env.ctx.lineTo(p.x[j], p.lo[j]);
        env.ctx.closePath();
      }, d.style.fillOpacity ?? 0.08);
      stroke(env, d, () => polyPath(env, p.x, p.up));
      stroke(env, d, () => polyPath(env, p.x, p.lo));
      stroke(env, dashed(d), () => polyPath(env, p.x, p.md), 1);
      for (const ys of p.lv) stroke(env, { ...d, style: { ...d.style, lineStyle: "dotted" } }, () => polyPath(env, p.x, ys), 1);
      const j = p.x.length - 1, xr = p.x[j] + 4;
      if (d.style.showLabels !== false) label(env, d, r.value.label, xr, p.md[j]);
      if (d.style.priceLabels) for (const y of [p.up[j], p.lo[j]]) label(env, d, env.fmt(env.priceOf(y)), xr, y - 3);
    },
    hit(env, [a, b], q, d) {
      const r = channelFor(env, d, method);
      if (r.status !== "ok") return distToSegment(q, a, b) <= TOL;
      const p = polylines(env, d, r.value);
      for (let j = 1; j < p.x.length; j++) {
        for (const ys of [p.up, p.lo, p.md]) if (distToSegment(q, { x: p.x[j - 1], y: ys[j - 1] }, { x: p.x[j], y: ys[j] }) <= TOL) return true;
        if (q.x >= p.x[j - 1] && q.x <= p.x[j]) {
          const t = (q.x - p.x[j - 1]) / (p.x[j] - p.x[j - 1] || 1);
          const yu = p.up[j - 1] + t * (p.up[j] - p.up[j - 1]), yl = p.lo[j - 1] + t * (p.lo[j] - p.lo[j - 1]);
          if (q.y >= Math.min(yu, yl) && q.y <= Math.max(yu, yl)) return true;
        }
      }
      return false;
    },
  };
}

/** Tool id → channel method for the anchored analytical channels. */
export const ANALYTICAL_CHANNELS: Readonly<Record<string, ChannelMethod>> = {
  "atr-channel": "atr",
  "stdev-channel": "stdev",
  "quantile-channel": "quantile",
  "adaptive-channel": "adaptive",
  "volume-channel": "volume",
  "vwap-channel": "vwap",
  "keltner-channel": "keltner",
  "donchian-channel": "donchian",
  "volatility-channel": "volatility",
};

export const CHANNEL_TOOLS: Readonly<Record<string, ToolSpec>> = {
  "flat-channel": flatChannel,
  "disjoint-channel": disjointChannel,
  ...Object.fromEntries(Object.entries(ANALYTICAL_CHANNELS).map(([id, m]) => [id, analytical(m)])),
};
