/**
 * Drawing tool definitions: anchor counts, rendering and body hit-testing for every tool.
 * Rendering receives a controlled environment (coordinate conversion only).
 */
import { FIB_EXTENSION, FIB_FAN, FIB_RETRACEMENT, FIB_TIME, distToEllipse, distToSegment, extendLine, fibExtensionLevels, fibRetracementLevels, linearRegression, pitchforkModel, pointInPolygon, type PitchforkVariant, riskReward, type P } from "./geometry.ts";
import type { DrawingData, DrawingPoint, DrawingType } from "./types.ts";
import { fmtMoney, outcomePnl, positionOutcome, positionSizing, type RiskSettings } from "./risk.ts";

export type ToolEnv = {
  ctx: CanvasRenderingContext2D;
  width: number;
  top: number;
  height: number;
  /** Default drawing colour for the theme. */
  color: string;
  text: string;
  bg: string;
  px(p: DrawingPoint): P;
  fmt(price: number): string;
  timeLabel(t: number): string;
  /** Bars between two anchors (signed, fractional), in the drawing's coordinate domain. */
  bars(a: DrawingPoint, b: DrawingPoint): number;
  /** x of the n-th bar after an anchor (Fibonacci time zones). */
  xAfter(a: DrawingPoint, n: number): number;
  /** Closes between two anchors as screen-x and price (regression channel). */
  closes(a: DrawingPoint, b: DrawingPoint): { x: number[]; price: number[] };
  yOf(price: number): number;
  /** OHLCV bars between two anchors (inclusive, clipped to loaded data); `from` is the first bar's index. */
  ohlcv(a: DrawingPoint, b: DrawingPoint): { from: number; bars: OhlcvBar[] };
  /** Price at a screen y on the drawing's scale (exact inverse of yOf, log scales included). */
  priceOf(y: number): number;
  /** Screen x of a (fractional) bar index. */
  xAt(i: number): number;
};
export type OhlcvBar = { o: number; h: number; l: number; c: number; v?: number; oi?: number };

export type ToolSpec = {
  /**
   * Anchors required. "multi" = 3 or more, finished with a double click. "freehand" = captured while the pointer is
   * pressed and dragged (2–512 points after simplification, unsnapped, fractional bar positions).
   */
  anchors: number | "multi" | "freehand";
  render(env: ToolEnv, pts: P[], d: DrawingData): void;
  hit(env: ToolEnv, pts: P[], p: P, d: DrawingData): boolean;
};

const TOL = 6;
const dash = (ctx: CanvasRenderingContext2D, s?: string) => ctx.setLineDash(s === "dashed" ? [6, 4] : s === "dotted" ? [1.5, 3] : []);
function stroke(env: ToolEnv, d: DrawingData, path: () => void, width?: number) {
  const { ctx } = env;
  ctx.strokeStyle = d.style.color ?? env.color;
  ctx.lineWidth = width ?? d.style.lineWidth ?? 1.5;
  dash(ctx, d.style.lineStyle);
  ctx.beginPath();
  path();
  ctx.stroke();
  ctx.setLineDash([]);
}
function fill(env: ToolEnv, d: DrawingData, path: () => void, alpha = d.style.fillOpacity ?? 0.12, color = d.style.fillColor ?? d.style.color ?? env.color) {
  const { ctx } = env;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  path();
  ctx.fill();
  ctx.globalAlpha = 1;
}
function label(env: ToolEnv, d: DrawingData, text: string, x: number, y: number, align: CanvasTextAlign = "left", box = false) {
  const { ctx } = env;
  ctx.font = `${d.style.fontSize ?? 11}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  if (box) {
    const w = ctx.measureText(text).width + 10;
    const bx = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
    ctx.fillStyle = d.style.fillColor ?? d.style.color ?? env.color;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(bx, y - 10, w, 20, 4);
    else ctx.rect(bx, y - 10, w, 20);
    ctx.fill();
    ctx.fillStyle = d.style.textColor ?? "#ffffff";
    ctx.fillText(text, bx + w / 2, y);
    ctx.textAlign = "center";
    return;
  }
  ctx.fillStyle = d.style.textColor ?? d.style.color ?? env.text;
  ctx.fillText(text, x, y);
}
const line = (env: ToolEnv, d: DrawingData, a: P, b: P) => stroke(env, d, () => {
  env.ctx.moveTo(a.x, a.y);
  env.ctx.lineTo(b.x, b.y);
});
const near = (p: P, a: P, b: P) => distToSegment(p, a, b) <= TOL;
const ext = (d: DrawingData, fallback: "segment" | "ray" | "line") => {
  if (d.style.extendLeft && d.style.extendRight) return "line";
  if (d.style.extendRight) return "ray";
  return fallback;
};
const pct = (a: number, b: number) => (a !== 0 ? ((b - a) / a) * 100 : NaN);
const fmtPct = (v: number) => (Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(2)}%` : "—");

/** Optional statistics labels shared by line tools: anchor prices/times, % change and bar count. */
function lineStats(env: ToolEnv, d: DrawingData, a: P, b: P) {
  const s = d.style;
  const [pa, pb] = d.points;
  if (s.priceLabels) {
    label(env, d, env.fmt(pa.price), a.x + 4, a.y + (a.y <= b.y ? -10 : 10));
    label(env, d, env.fmt(pb.price), b.x + 4, b.y + (b.y < a.y ? -10 : 10));
  }
  if (s.timeLabels) {
    label(env, d, env.timeLabel(pa.time), a.x, env.top + env.height - 10, "center");
    label(env, d, env.timeLabel(pb.time), b.x, env.top + env.height - 10, "center");
  }
  const parts: string[] = [];
  if (s.percentChange) parts.push(`${env.fmt(pb.price - pa.price)} (${fmtPct(pct(pa.price, pb.price))})`);
  if (s.barCount) parts.push(`${Math.round(env.bars(pa, pb))} bars`);
  if (parts.length) label(env, d, parts.join(" · "), (a.x + b.x) / 2, (a.y + b.y) / 2 - 12, "center", true);
}

function twoLine(mode: "segment" | "ray" | "line"): ToolSpec {
  return {
    anchors: 2,
    render(env, [a, b], d) {
      const [p, q] = extendLine(a, b, 0, env.width, ext(d, mode));
      line(env, d, p, q);
      lineStats(env, d, a, b);
    },
    hit(env, [a, b], p, d) {
      const [x, y] = extendLine(a, b, 0, env.width, ext(d, mode));
      return near(p, x, y);
    },
  };
}

/** Per-level style: colour (levelColors by index, else the drawing colour) and visibility (hiddenLevels). */
function levelStyle(d: DrawingData, level: number, i: number): DrawingData | null {
  if (d.style.hiddenLevels?.some((h) => Math.abs(h - level) < 1e-9)) return null;
  const c = d.style.levelColors?.[i];
  return c ? { ...d, style: { ...d.style, color: c } } : d;
}
function levelLabel(env: ToolEnv, d: DrawingData, level: number, price: number): string {
  const parts: string[] = [];
  if (d.style.percentLabels !== false) parts.push(`${(level * 100).toFixed(1)}%`);
  if (d.style.priceLabels !== false) parts.push(env.fmt(price));
  return parts.join("  ");
}
function fibLevels(env: ToolEnv, d: DrawingData, x0: number, x1: number, items: { level: number; price: number }[]) {
  const shown = items.map((it, i) => ({ ...it, ds: levelStyle(d, it.level, i) })).filter((it) => it.ds) as { level: number; price: number; ds: DrawingData }[];
  if (d.style.fillOpacity) {
    const sorted = [...shown].sort((p, q) => p.price - q.price);
    for (let i = 1; i < sorted.length; i++) {
      const y0 = env.yOf(sorted[i - 1].price), y1 = env.yOf(sorted[i].price);
      fill(env, sorted[i].ds, () => env.ctx.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)), d.style.fillOpacity, sorted[i].ds.style.color ?? env.color);
    }
  }
  const align = d.style.labelAlign ?? "left";
  for (const { level, price, ds } of shown) {
    const y = env.yOf(price);
    stroke(env, ds, () => {
      env.ctx.moveTo(x0, y);
      env.ctx.lineTo(x1, y);
    }, level === 0 || level === 1 ? 1.5 : 1);
    // Keep left labels readable when the drawing's left edge is scrolled out of view.
    if (d.style.showLabels === false) continue;
    const text = levelLabel(env, d, level, price);
    if (!text) continue;
    const lo = Math.min(x0, x1), hi = Math.max(x0, x1);
    if (align === "right") label(env, ds, text, Math.min(hi, env.width) - 4, y - 8, "right");
    else if (align === "center") label(env, ds, text, (Math.max(lo, 0) + Math.min(hi, env.width)) / 2, y - 8, "center");
    else label(env, ds, text, Math.max(4, lo + 4), y - 8);
  }
}
/** Fan ray target: fraction f of the price distance at the second anchor's time, measured from b (or from a when reversed). */
const fanPoint = (a: P, b: P, f: number, reverse?: boolean): P => (reverse ? { x: b.x, y: a.y + (b.y - a.y) * f } : { x: b.x, y: b.y + (a.y - b.y) * f });
function logUnavailable(env: ToolEnv, d: DrawingData, a: P, b: P) {
  line(env, { ...d, style: { ...d.style, lineStyle: "dashed" } }, a, b);
  label(env, d, "Log levels need positive prices", Math.min(a.x, b.x), Math.min(a.y, b.y) - 6);
}

const riskOf = (d: DrawingData): RiskSettings => ({ accountSize: d.style.accountSize, riskPercent: d.style.riskPercent, quantity: d.style.quantity, lotSize: d.style.lotSize, tickSize: d.style.tickSize, costs: d.style.costs });
/** Absolute (fractional) bar index of an anchor. */
const absIdx = (env: ToolEnv, p: DrawingPoint) => (env.px(p).x - env.xAt(0)) / (env.xAt(1) - env.xAt(0) || 1);

function positionTool(side: "long" | "short"): ToolSpec {
  return {
    anchors: 3,
    render(env, [e, t, s], d) {
      const [entry, target, stop] = [d.points[0].price, d.points[1].price, d.points[2].price];
      const x0 = e.x, x1 = Math.max(t.x, s.x, e.x + 40);
      const profit = d.style.fillColor ?? "#22c55e";
      const loss = "#ef4444";
      fill(env, d, () => env.ctx.rect(x0, Math.min(e.y, t.y), x1 - x0, Math.abs(t.y - e.y)), 0.18, profit);
      fill(env, d, () => env.ctx.rect(x0, Math.min(e.y, s.y), x1 - x0, Math.abs(s.y - e.y)), 0.18, loss);
      line(env, d, { x: x0, y: e.y }, { x: x1, y: e.y });
      const rr = riskReward(side, entry, stop, target), cfg = riskOf(d), z = positionSizing(side, entry, stop, target, cfg);
      const ticks = (n: number | null) => (n === null ? "" : ` · ${n} ticks`);
      const name = side === "long" ? "Long" : "Short";
      let tag = rr.valid ? `${name} · R:R ${rr.ratio.toFixed(2)}` : `${name} · invalid levels`;
      if (rr.valid && z.quantity > 0) {
        tag += ` · qty ${z.quantity}${cfg.lotSize ? ` (${+z.lots.toFixed(2)} lots)` : ""} · risk ${fmtMoney(z.moneyRisk)}${z.accountRiskPct !== null ? ` (${z.accountRiskPct.toFixed(2)}% of account)` : ""} · reward ${fmtMoney(z.moneyReward)}${cfg.costs ? ` · net R:R ${z.netRatio.toFixed(2)} after costs ${fmtMoney(cfg.costs)}` : ""}`;
      } else if (rr.valid && z.source === "none" && (cfg.accountSize || cfg.riskPercent)) tag += " · set account size and risk % (or a quantity) to size";
      label(env, d, `Target ${env.fmt(target)} (${fmtPct(rr.rewardPct)})${ticks(z.rewardTicks)}`, x0 + 4, t.y + (t.y < e.y ? 10 : -10));
      label(env, d, `Stop ${env.fmt(stop)} (−${Number.isFinite(rr.riskPct) ? Math.abs(rr.riskPct).toFixed(2) : "—"}%)${ticks(z.riskTicks)}`, x0 + 4, s.y + (s.y < e.y ? 10 : -10));
      label(env, d, tag, (x0 + x1) / 2, e.y - 10, "center", true);
      if (rr.valid) {
        const eIdx = Math.floor(absIdx(env, d.points[0]) + 1e-9), end = Math.max(absIdx(env, d.points[1]), absIdx(env, d.points[2]));
        const o = env.ohlcv(d.points[0], { time: Math.max(d.points[1].time, d.points[2].time), price: entry });
        const out = positionOutcome(side, entry, stop, target, eIdx, end, o.from, o.bars);
        const pnl = outcomePnl(side, entry, out, z, cfg.costs ?? 0), money = pnl === null ? "" : ` (${pnl >= 0 ? "+" : ""}${fmtMoney(pnl)})`;
        const text = out.status === "target" ? `Outcome: target reached after ${out.at - eIdx} bars${out.gap ? `, gap fill at open ${env.fmt(out.exit)}` : ""}${money}`
          : out.status === "stop" ? `Outcome: stopped after ${out.at - eIdx} bars${out.gap ? `, gap fill at open ${env.fmt(out.exit)}` : ""}${money}`
          : out.status === "ambiguous" ? `Outcome: ambiguous (both levels inside one bar, ${out.at - eIdx} bars after entry)`
          : out.status === "open" ? `Outcome: open · last close ${env.fmt(out.mark)}${money}`
          : "Outcome: pending (no bars after entry)";
        label(env, d, text, (x0 + x1) / 2, e.y + 14, "center");
      }
    },
    hit(env, [e, t, s], p) {
      const x0 = e.x, x1 = Math.max(t.x, s.x, e.x + 40);
      const ys = [e.y, t.y, s.y];
      return p.x >= x0 - TOL && p.x <= x1 + TOL && p.y >= Math.min(...ys) - TOL && p.y <= Math.max(...ys) + TOL;
    },
  };
}

/** Channel boundary end points after left/right extension to the plot edges. */
function channelEnds(env: ToolEnv, d: DrawingData, a: P, b: P): [P, P] {
  const l = a.x <= b.x ? a : b, r = a.x <= b.x ? b : a;
  const k = (r.y - l.y) / (r.x - l.x || 1);
  const L = d.style.extendLeft ? { x: 0, y: l.y - k * l.x } : l;
  const R = d.style.extendRight ? { x: env.width, y: r.y + k * (env.width - r.x) } : r;
  return [L, R];
}

export const TOOLS: Record<DrawingType, ToolSpec> = {
  trendline: twoLine("segment"),
  ray: twoLine("ray"),
  "extended-line": twoLine("line"),
  arrow: {
    anchors: 2,
    render(env, [a, b], d) {
      line(env, d, a, b);
      lineStats(env, d, a, b);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const s = 10 + (d.style.lineWidth ?? 1.5) * 2;
      env.ctx.fillStyle = d.style.color ?? env.color;
      env.ctx.beginPath();
      env.ctx.moveTo(b.x, b.y);
      env.ctx.lineTo(b.x - s * Math.cos(ang - 0.4), b.y - s * Math.sin(ang - 0.4));
      env.ctx.lineTo(b.x - s * Math.cos(ang + 0.4), b.y - s * Math.sin(ang + 0.4));
      env.ctx.fill();
    },
    hit: (env, [a, b], p) => near(p, a, b),
  },
  "horizontal-line": {
    anchors: 1,
    render(env, [a], d) {
      line(env, d, { x: 0, y: a.y }, { x: env.width, y: a.y });
      if (d.style.showLabels !== false) label(env, d, d.text ? `${d.text} · ${env.fmt(d.points[0].price)}` : env.fmt(d.points[0].price), 6, a.y - 8);
    },
    hit: (env, [a], p) => Math.abs(p.y - a.y) <= TOL,
  },
  "horizontal-ray": {
    anchors: 1,
    render(env, [a], d) {
      line(env, d, a, { x: env.width, y: a.y });
      if (d.style.showLabels !== false) label(env, d, env.fmt(d.points[0].price), a.x + 4, a.y - 8);
    },
    hit: (env, [a], p) => p.x >= a.x - TOL && Math.abs(p.y - a.y) <= TOL,
  },
  "vertical-line": {
    anchors: 1,
    render(env, [a], d) {
      line(env, d, { x: a.x, y: env.top }, { x: a.x, y: env.top + env.height });
      if (d.style.showLabels !== false) label(env, d, env.timeLabel(d.points[0].time), a.x + 4, env.top + 12);
    },
    hit: (env, [a], p) => Math.abs(p.x - a.x) <= TOL,
  },
  "parallel-channel": {
    anchors: 3,
    render(env, [a, b, c], d) {
      const dy = c.y - (a.y + ((b.y - a.y) * (c.x - a.x)) / (b.x - a.x || 1));
      const [a1, b1] = channelEnds(env, d, a, b);
      const a2 = { x: a1.x, y: a1.y + dy }, b2 = { x: b1.x, y: b1.y + dy };
      fill(env, d, () => {
        env.ctx.moveTo(a1.x, a1.y);
        env.ctx.lineTo(b1.x, b1.y);
        env.ctx.lineTo(b2.x, b2.y);
        env.ctx.lineTo(a2.x, a2.y);
        env.ctx.closePath();
      });
      line(env, d, a1, b1);
      line(env, d, a2, b2);
      // Internal levels: fractions of the way from the anchored line (0) to the parallel (1); default midline.
      for (const f of d.style.levels ?? [0.5]) {
        if (!(f > 0 && f < 1)) continue;
        stroke(env, { ...d, style: { ...d.style, lineStyle: "dashed" } }, () => {
          env.ctx.moveTo(a1.x, a1.y + dy * f);
          env.ctx.lineTo(b1.x, b1.y + dy * f);
        }, 1);
      }
      if (d.style.priceLabels) {
        const r = b1.x >= a1.x ? b1 : a1;
        for (const yy of [r.y, r.y + dy]) label(env, d, env.fmt(env.priceOf(yy)), r.x + 4, yy - 3);
      }
    },
    hit(env, [a, b, c], p, d) {
      const dy = c.y - (a.y + ((b.y - a.y) * (c.x - a.x)) / (b.x - a.x || 1));
      const [a1, b1] = channelEnds(env, d, a, b);
      return near(p, a1, b1) || near(p, { x: a1.x, y: a1.y + dy }, { x: b1.x, y: b1.y + dy }) || pointInPolygon(p, [a1, b1, { x: b1.x, y: b1.y + dy }, { x: a1.x, y: a1.y + dy }]);
    },
  },
  "regression-channel": {
    anchors: 2,
    render(env, [a, b], d) {
      const c = env.closes(d.points[0], d.points[1]);
      const r = linearRegression(c.x, c.price);
      if (!r) {
        line(env, d, a, b);
        return;
      }
      const k = d.style.multiplier ?? 2;
      const xa = d.style.extendLeft ? 0 : Math.min(a.x, b.x), xb = d.style.extendRight ? env.width : Math.max(a.x, b.x);
      const y = (x: number, m: number) => env.yOf(r.intercept + r.slope * x + m * k * r.sd);
      fill(env, d, () => {
        env.ctx.moveTo(xa, y(xa, 1));
        env.ctx.lineTo(xb, y(xb, 1));
        env.ctx.lineTo(xb, y(xb, -1));
        env.ctx.lineTo(xa, y(xa, -1));
        env.ctx.closePath();
      }, 0.08);
      for (const m of [1, 0, -1]) line(env, m ? { ...d, style: { ...d.style, lineStyle: "dashed" } } : d, { x: xa, y: y(xa, m) }, { x: xb, y: y(xb, m) });
      if (d.style.showLabels !== false) label(env, d, `±${k}σ · ${c.x.length} bars`, xb + 4, y(xb, 0));
      if (d.style.priceLabels) for (const m of [1, -1]) label(env, d, env.fmt(r.intercept + r.slope * xb + m * k * r.sd), xb + 4, y(xb, m) - 3);
    },
    hit: (env, [a, b], p) => p.x >= Math.min(a.x, b.x) - TOL && p.x <= Math.max(a.x, b.x) + TOL && near(p, a, b) || (p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) && Math.abs(p.y - (a.y + b.y) / 2) < Math.abs(b.y - a.y) / 2 + 30),
  },
  pitchfork: pitchforkTool("andrews"),
  "fib-retracement": {
    anchors: 2,
    render(env, [a, b], d) {
      const items = fibRetracementLevels(d.points[0].price, d.points[1].price, d.style.levels ?? FIB_RETRACEMENT, { log: d.style.logScale, reverse: d.style.reverse });
      if (!items) return logUnavailable(env, d, a, b);
      const x0 = d.style.extendLeft ? 0 : Math.min(a.x, b.x), x1 = d.style.extendRight ? env.width : Math.max(a.x, b.x);
      fibLevels(env, d, x0, x1, items);
      stroke(env, { ...d, style: { ...d.style, lineStyle: "dashed" } }, () => {
        env.ctx.moveTo(a.x, a.y);
        env.ctx.lineTo(b.x, b.y);
      }, 1);
    },
    hit: (env, [a, b], p) => p.x >= Math.min(a.x, b.x) - TOL && p.x <= Math.max(a.x, b.x) + TOL && p.y >= Math.min(a.y, b.y) - TOL && p.y <= Math.max(a.y, b.y) + TOL,
  },
  "fib-extension": {
    anchors: 3,
    render(env, [a, b, c], d) {
      line(env, { ...d, style: { ...d.style, lineStyle: "dashed" } }, a, b);
      line(env, { ...d, style: { ...d.style, lineStyle: "dashed" } }, b, c);
      const items = fibExtensionLevels(d.points[0].price, d.points[1].price, d.points[2].price, d.style.levels ?? FIB_EXTENSION, { log: d.style.logScale });
      if (!items) return logUnavailable(env, d, a, c);
      fibLevels(env, d, d.style.extendLeft ? 0 : c.x, d.style.extendRight ? env.width : Math.max(c.x + 120, b.x), items);
    },
    hit: (env, [a, b, c], p) => near(p, a, b) || near(p, b, c) || (p.x >= c.x && p.x <= Math.max(c.x + 120, b.x)),
  },
  "fib-timezones": {
    anchors: 2,
    render(env, _pts, d) {
      const unit = Math.max(1, Math.round(Math.abs(env.bars(d.points[0], d.points[1]))));
      for (const f of FIB_TIME) {
        const x = env.xAfter(d.points[0], f * unit);
        if (x > env.width + 1) break;
        line(env, d, { x, y: env.top }, { x, y: env.top + env.height });
        if (d.style.showLabels !== false) label(env, d, String(f), x + 3, env.top + 10);
      }
    },
    hit(env, [a], p, d) {
      const unit = Math.max(1, Math.round(Math.abs(env.bars(d.points[0], d.points[1]))));
      return FIB_TIME.some((f) => Math.abs(env.xAfter(d.points[0], f * unit) - p.x) <= TOL) || Math.abs(p.x - a.x) <= TOL;
    },
  },
  "fib-fan": {
    anchors: 2,
    render(env, [a, b], d) {
      (d.style.levels ?? FIB_FAN).forEach((f, i) => {
        const ds = levelStyle(d, f, i);
        if (!ds) return;
        const q = fanPoint(a, b, f, d.style.reverse);
        const [p, r] = extendLine(a, q, 0, env.width, "ray");
        line(env, ds, p, r);
        if (d.style.showLabels !== false && d.style.percentLabels !== false) label(env, ds, `${(f * 100).toFixed(1)}%`, q.x + 4, q.y);
      });
      line(env, d, a, b);
    },
    hit: (env, [a, b], p, d) => near(p, a, b) || (d.style.levels ?? FIB_FAN).some((f) => {
      const [x, y] = extendLine(a, fanPoint(a, b, f, d.style.reverse), 0, env.width, "ray");
      return near(p, x, y);
    }),
  },
  "fib-channel": {
    anchors: 3,
    render(env, [a, b, c], d) {
      const off = c.y - (a.y + ((b.y - a.y) * (c.x - a.x)) / (b.x - a.x || 1));
      (d.style.levels ?? [0, 0.382, 0.618, 1, 1.618]).forEach((f0, i) => {
        const ds = levelStyle(d, f0, i);
        if (!ds) return;
        const f = d.style.reverse ? 1 - f0 : f0;
        const [p, q] = extendLine({ x: a.x, y: a.y + off * f }, { x: b.x, y: b.y + off * f }, 0, env.width, ext(d, "segment"));
        line(env, ds, p, q);
        if (d.style.showLabels !== false && d.style.percentLabels !== false) label(env, ds, `${(f0 * 100).toFixed(1)}%`, q.x + 4, q.y);
      });
    },
    hit(env, [a, b, c], p, d) {
      const off = c.y - (a.y + ((b.y - a.y) * (c.x - a.x)) / (b.x - a.x || 1));
      return (d.style.levels ?? [0, 0.382, 0.618, 1, 1.618]).some((f0) => {
        const f = d.style.reverse ? 1 - f0 : f0;
        return near(p, { x: a.x, y: a.y + off * f }, { x: b.x, y: b.y + off * f });
      });
    },
  },
  rectangle: {
    anchors: 2,
    render(env, [a, b], d) {
      const r = () => env.ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      fill(env, d, r);
      stroke(env, d, r);
      if (d.text) label(env, d, d.text, Math.min(a.x, b.x) + 6, Math.min(a.y, b.y) + 10);
    },
    hit: (env, [a, b], p) => p.x >= Math.min(a.x, b.x) - TOL && p.x <= Math.max(a.x, b.x) + TOL && p.y >= Math.min(a.y, b.y) - TOL && p.y <= Math.max(a.y, b.y) + TOL,
  },
  ellipse: {
    anchors: 2,
    render(env, [a, b], d) {
      const e = () => env.ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2 || 1, Math.abs(b.y - a.y) / 2 || 1, 0, 0, Math.PI * 2);
      fill(env, d, e);
      stroke(env, d, e);
    },
    hit(env, [a, b], p) {
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, rx = Math.abs(b.x - a.x) / 2 || 1, ry = Math.abs(b.y - a.y) / 2 || 1;
      return ((p.x - cx) / rx) ** 2 + ((p.y - cy) / ry) ** 2 <= 1 || distToEllipse(p, a, b) <= TOL;
    },
  },
  triangle: {
    anchors: 3,
    render(env, pts, d) {
      const path = () => {
        env.ctx.moveTo(pts[0].x, pts[0].y);
        env.ctx.lineTo(pts[1].x, pts[1].y);
        env.ctx.lineTo(pts[2].x, pts[2].y);
        env.ctx.closePath();
      };
      fill(env, d, path);
      stroke(env, d, path);
    },
    hit: (env, pts, p) => pointInPolygon(p, pts) || pts.some((q, i) => near(p, q, pts[(i + 1) % 3])),
  },
  polygon: {
    anchors: "multi",
    render(env, pts, d) {
      const path = () => {
        pts.forEach((q, i) => (i ? env.ctx.lineTo(q.x, q.y) : env.ctx.moveTo(q.x, q.y)));
        env.ctx.closePath();
      };
      fill(env, d, path);
      stroke(env, d, path);
    },
    hit: (env, pts, p) => pointInPolygon(p, pts) || pts.some((q, i) => near(p, q, pts[(i + 1) % pts.length])),
  },
  text: {
    anchors: 1,
    render(env, [a], d) {
      label(env, { ...d, style: { ...d.style, fontSize: d.style.fontSize ?? 13 } }, d.text ?? "Text", a.x, a.y);
    },
    hit(env, [a], p, d) {
      env.ctx.font = `${d.style.fontSize ?? 13}px ui-sans-serif, system-ui, sans-serif`;
      const w = env.ctx.measureText(d.text ?? "Text").width;
      return p.x >= a.x - TOL && p.x <= a.x + w + TOL && Math.abs(p.y - a.y) <= (d.style.fontSize ?? 13);
    },
  },
  "price-label": {
    anchors: 1,
    render(env, [a], d) {
      label(env, d, d.text ? `${d.text} ${env.fmt(d.points[0].price)}` : env.fmt(d.points[0].price), a.x + 8, a.y, "left", true);
      env.ctx.fillStyle = d.style.color ?? env.color;
      env.ctx.beginPath();
      env.ctx.arc(a.x, a.y, 3, 0, Math.PI * 2);
      env.ctx.fill();
    },
    hit: (env, [a], p) => p.x >= a.x - TOL && p.x <= a.x + 120 && Math.abs(p.y - a.y) <= 11,
  },
  callout: {
    anchors: 2,
    render(env, [a, b], d) {
      line(env, d, a, b);
      label(env, d, d.text ?? "Note", b.x, b.y, "center", true);
    },
    hit: (env, [a, b], p) => near(p, a, b) || (Math.abs(p.x - b.x) <= 60 && Math.abs(p.y - b.y) <= 11),
  },
  "price-range": {
    anchors: 2,
    render(env, [a, b], d) {
      const x = (a.x + b.x) / 2;
      fill(env, d, () => env.ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x) || 2, Math.abs(b.y - a.y)), 0.1);
      line(env, d, { x, y: a.y }, { x, y: b.y });
      const p1 = d.points[0].price, p2 = d.points[1].price, cfg = riskOf(d);
      const ticks = cfg.tickSize && cfg.tickSize > 0 ? ` · ${Math.round((p2 - p1) / cfg.tickSize)} ticks` : "";
      const qty = cfg.quantity && cfg.quantity > 0 ? cfg.quantity : 0;
      const money = qty ? ` · ${fmtMoney((p2 - p1) * qty)} for qty ${qty}` : "";
      label(env, d, `${env.fmt(p2 - p1)} (${fmtPct(pct(p1, p2))})${ticks}${money}`, x, b.y + (b.y < a.y ? -14 : 14), "center", true);
    },
    hit: (env, [a, b], p) => p.x >= Math.min(a.x, b.x) - TOL && p.x <= Math.max(a.x, b.x) + TOL && p.y >= Math.min(a.y, b.y) - TOL && p.y <= Math.max(a.y, b.y) + TOL,
  },
  "date-range": {
    anchors: 2,
    render(env, [a, b], d) {
      const y = (a.y + b.y) / 2;
      fill(env, d, () => env.ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y) || 2), 0.1);
      line(env, d, { x: a.x, y }, { x: b.x, y });
      const bars = Math.round(env.bars(d.points[0], d.points[1]));
      const days = Math.abs(d.points[1].time - d.points[0].time) / 86400;
      label(env, d, `${bars} bars · ${days >= 1 ? days.toFixed(1) + " d" : (days * 24).toFixed(1) + " h"}`, (a.x + b.x) / 2, y - 14, "center", true);
    },
    hit: (env, [a, b], p) => p.x >= Math.min(a.x, b.x) - TOL && p.x <= Math.max(a.x, b.x) + TOL && p.y >= Math.min(a.y, b.y) - TOL && p.y <= Math.max(a.y, b.y) + TOL,
  },
  "date-price-range": {
    anchors: 2,
    render(env, [a, b], d) {
      const r = () => env.ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      fill(env, d, r, 0.1);
      stroke(env, d, r, 1);
      const p1 = d.points[0].price, p2 = d.points[1].price;
      const bars = Math.round(env.bars(d.points[0], d.points[1]));
      label(env, d, `${env.fmt(p2 - p1)} (${fmtPct(pct(p1, p2))}) · ${bars} bars`, (a.x + b.x) / 2, Math.max(a.y, b.y) + 14, "center", true);
    },
    hit: (env, [a, b], p) => p.x >= Math.min(a.x, b.x) - TOL && p.x <= Math.max(a.x, b.x) + TOL && p.y >= Math.min(a.y, b.y) - TOL && p.y <= Math.max(a.y, b.y) + TOL,
  },
  "long-position": positionTool("long"),
  "short-position": positionTool("short"),
};

/** Rendering helpers for tools registered on top of the built-ins (XChart PRO tool packs; not part of the public SDK index). */
// ---------------------------------------------------------------- pitchforks (B.07)
/** Default pitchfork levels: median (0) and tines (±1). Internal ratios (e.g. ±0.5) and warning lines (±2, ±3) are extra levels. */
export const PITCHFORK_LEVELS = [-1, 0, 1];
type ForkLine = { r: number; idx: number; pts: P[]; endPrice: number };
/**
 * Lines of a pitchfork drawing, computed in bar–price space (pitchforkModel) and sampled to screen through the pane's
 * price scale, so every line keeps its bar/price meaning on any zoom or scale (straight on linear scales).
 */
function forkLines(env: ToolEnv, d: DrawingData, variant: PitchforkVariant) {
  const [A, B, C] = d.points;
  const m = pitchforkModel(variant, { i: 0, p: A.price }, { i: env.bars(A, B), p: B.price }, { i: env.bars(A, C), p: C.price });
  if (!m) return null;
  const x0 = env.px(A).x, dx = env.xAt(1) - env.xAt(0) || 1;
  const iOf = (x: number) => (x - x0) / dx, xOf = (i: number) => x0 + i * dx;
  const dir = Math.sign(m.mid.i - m.origin.i);
  const far = dir > 0 ? iOf(env.width) : iOf(0), near0 = dir > 0 ? iOf(0) : iOf(env.width);
  const iEnd = d.style.extendRight === false ? m.mid.i + (m.mid.i - m.origin.i) : far;
  const lines: ForkLine[] = (d.style.levels ?? PITCHFORK_LEVELS).map((r, idx) => {
    const i0 = d.style.extendLeft ? near0 : m.startBar(r), pts: P[] = [];
    if ((iEnd - i0) * dir > 0) for (let s = 0; s <= 24; s++) {
      const i = i0 + ((iEnd - i0) * s) / 24;
      pts.push({ x: xOf(i), y: env.yOf(m.priceAt(r, i)) });
    }
    return { r, idx, pts, endPrice: m.priceAt(r, iEnd) };
  });
  return { m, lines, originPx: { x: xOf(m.origin.i), y: env.yOf(m.origin.p) } };
}
const polyPath = (env: ToolEnv, pts: P[]) => pts.forEach((q, j) => (j ? env.ctx.lineTo(q.x, q.y) : env.ctx.moveTo(q.x, q.y)));
/** A pitchfork tool for one variant: median, tines, extra levels (internal / warning), extensions, labels, colours, fill. */
export function pitchforkTool(variant: PitchforkVariant): ToolSpec {
  return {
    anchors: 3,
    render(env, [a, b, c], d) {
      const g = forkLines(env, d, variant);
      line(env, { ...d, style: { ...d.style, lineStyle: "dotted" } }, b, c);
      if (!g) return label(env, d, "Median line undefined (origin and handle on the same bar)", a.x + 4, a.y - 6);
      if (variant !== "andrews") line(env, { ...d, style: { ...d.style, lineStyle: "dotted" } }, a, g.originPx);
      const shown = g.lines.map((l) => ({ ...l, ds: levelStyle(d, l.r, l.idx) })).filter((l) => l.ds && l.pts.length > 1) as (ForkLine & { ds: DrawingData })[];
      if (d.style.fillOpacity) {
        const sorted = [...shown].sort((p, q) => p.r - q.r);
        for (let k = 1; k < sorted.length; k++) fill(env, sorted[k].ds, () => { polyPath(env, sorted[k - 1].pts); [...sorted[k].pts].reverse().forEach((q) => env.ctx.lineTo(q.x, q.y)); env.ctx.closePath(); }, d.style.fillOpacity, sorted[k].ds.style.color ?? env.color);
      }
      for (const l of shown) {
        stroke(env, l.r === 0 || Math.abs(l.r) === 1 ? l.ds : { ...l.ds, style: { ...l.ds.style, lineStyle: l.ds.style.lineStyle ?? "dashed" } }, () => polyPath(env, l.pts));
        const q = l.pts[l.pts.length - 1], parts: string[] = [];
        if (d.style.showLabels && l.r !== 0) parts.push(String(l.r));
        if (d.style.priceLabels) parts.push(env.fmt(l.endPrice));
        if (parts.length) label(env, l.ds, parts.join("  "), q.x - 60, q.y - 4);
      }
    },
    hit(env, [, b, c], p, d) {
      const g = forkLines(env, d, variant);
      return near(p, b, c) || !!g?.lines.some((l) => l.pts.some((q, j) => j > 0 && distToSegment(p, l.pts[j - 1], q) <= TOL));
    },
  };
}

export const toolKit = { stroke, fill, label, line, near, ext, pct, fmtPct, lineStats, levelStyle, levelLabel, fibLevels, TOL };

export const MIN_ANCHORS = (t: DrawingType) => (TOOLS[t].anchors === "multi" ? 3 : TOOLS[t].anchors === "freehand" ? 2 : (TOOLS[t].anchors as number));
