/**
 * Universal graphical primitives (B.03.2). Declarative, JSON-safe shapes whose coordinates are time/price
 * (never pixels); screen positions are derived at render time from the pane geometry. Reuses the engine's
 * geometry helpers. Analytical engines (patterns, profiles, footprint, forecasts, AI) emit primitives;
 * observed-data primitives (histogram/heatmap cells, trade markers, profile bars) REQUIRE provenance so
 * unverified data is never rendered as if it were observed.
 */
import { distToEllipse, distToSegment, extendLine, pointInPolygon, type P } from "../xchart-sdk/drawings/geometry.ts";
import type { Provenance } from "./contracts/provenance.ts";
import { validateProvenance } from "./contracts/provenance.ts";

export type TP = { t: number; p: number };
export type PrimStyle = { color?: string; width?: number; dash?: "solid" | "dashed" | "dotted"; fill?: string; opacity?: number };

export type Primitive = PrimStyle & (
  | { kind: "point"; at: TP; radius?: number }
  | { kind: "line"; a: TP; b: TP }
  | { kind: "ray"; a: TP; b: TP }
  | { kind: "segment"; a: TP; b: TP }
  | { kind: "parallel"; a: TP; b: TP; offset: number }
  | { kind: "polygon"; pts: TP[] }
  | { kind: "curve"; pts: TP[] }
  | { kind: "arc"; center: TP; edge: TP; from: number; to: number }
  | { kind: "circle"; center: TP; edge: TP }
  | { kind: "ellipse"; a: TP; b: TP }
  | { kind: "region"; upper: TP[]; lower: TP[] }
  | { kind: "rectangle"; a: TP; b: TP }
  | { kind: "text"; at: TP; text: string; align?: "left" | "center" | "right" }
  | { kind: "handle"; at: TP }
  | { kind: "label"; at: TP; text: string }
  | { kind: "measure"; a: TP; b: TP }
  | { kind: "price-band"; from: number; to: number }
  | { kind: "time-band"; from: number; to: number }
  | { kind: "histogram-cell"; t0: number; t1: number; p0: number; p1: number; value: number; max: number; provenance: Provenance }
  | { kind: "heatmap-cell"; t0: number; t1: number; p0: number; p1: number; intensity: number; provenance: Provenance }
  | { kind: "trade-marker"; at: TP; qty: number; side: "buy-aggressor" | "sell-aggressor" | "unknown"; provenance: Provenance }
  | { kind: "profile-bar"; anchorT: number; p0: number; p1: number; value: number; max: number; widthBars: number; provenance: Provenance }
  | { kind: "confidence-band"; upper: TP[]; lower: TP[]; level: number; method: string }
  | { kind: "price-path"; pts: TP[]; label?: string }
);
export type PrimitiveKind = Primitive["kind"];

export const PRIMITIVE_KINDS: readonly PrimitiveKind[] = [
  "point", "line", "ray", "segment", "parallel", "polygon", "curve", "arc", "circle", "ellipse", "region", "rectangle", "text", "handle", "label",
  "measure", "price-band", "time-band", "histogram-cell", "heatmap-cell", "trade-marker", "profile-bar", "confidence-band", "price-path",
];
/** Kinds that display observed market data and therefore require provenance. */
export const OBSERVED_KINDS: ReadonlySet<PrimitiveKind> = new Set(["histogram-cell", "heatmap-cell", "trade-marker", "profile-bar"]);

/** Pane geometry: time → x and price → y (both derived; nothing stored in pixels). */
export type PaneGeo = { x(t: number): number; y(p: number): number; width: number; top: number; height: number; barWidth: number };

const fin = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const tpOk = (q: unknown) => !!q && fin((q as TP).t) && fin((q as TP).p);

export function validatePrimitive(x: unknown): string[] {
  const e: string[] = [];
  const o = x as Primitive & Record<string, unknown>;
  if (!o || !PRIMITIVE_KINDS.includes(o.kind)) return [`unknown primitive ${String(o?.kind)}`];
  for (const k of ["at", "a", "b", "center", "edge"]) if (k in o && !tpOk(o[k])) e.push(`${o.kind}.${k} must be {t, p} finite`);
  for (const k of ["pts", "upper", "lower"]) if (k in o) {
    const v = o[k];
    if (!Array.isArray(v) || v.length > 5000 || !v.every(tpOk)) e.push(`${o.kind}.${k} must be up to 5000 finite points`);
  }
  if ((o.kind === "polygon" && (o.pts?.length ?? 0) < 3) || ((o.kind === "curve" || o.kind === "price-path") && (o.pts?.length ?? 0) < 2)) e.push(`${o.kind} needs more points`);
  if ((o.kind === "region" || o.kind === "confidence-band") && o.upper?.length !== o.lower?.length) e.push(`${o.kind} upper/lower lengths differ`);
  if (o.kind === "confidence-band" && !(fin(o.level) && o.level > 0 && o.level < 1)) e.push("confidence level must be in (0, 1)");
  if ((o.kind === "text" || o.kind === "label") && (typeof o.text !== "string" || o.text.length > 200)) e.push("text must be ≤200 characters");
  if (OBSERVED_KINDS.has(o.kind)) {
    const pe = validateProvenance((o as { provenance?: unknown }).provenance);
    if (pe.length) e.push(`${o.kind} shows observed data and needs provenance: ${pe.join(", ")}`);
  }
  if ((o.kind === "histogram-cell" || o.kind === "profile-bar") && !(fin(o.value) && fin(o.max) && o.max > 0 && o.value >= 0)) e.push(`${o.kind} value/max invalid`);
  if (o.kind === "heatmap-cell" && !(fin(o.intensity) && o.intensity >= 0 && o.intensity <= 1)) e.push("heatmap intensity must be 0–1");
  if (o.opacity !== undefined && !(fin(o.opacity) && o.opacity >= 0 && o.opacity <= 1)) e.push("opacity must be 0–1");
  return e;
}

const px = (g: PaneGeo, q: TP): P => ({ x: g.x(q.t), y: g.y(q.p) });
const DASH = { solid: [], dashed: [6, 4], dotted: [1.5, 3] } as const;

function strokePath(ctx: CanvasRenderingContext2D, s: PrimStyle, path: () => void, def: string) {
  ctx.strokeStyle = s.color ?? def;
  ctx.lineWidth = s.width ?? 1.5;
  ctx.setLineDash([...DASH[s.dash ?? "solid"]]);
  ctx.beginPath();
  path();
  ctx.stroke();
  ctx.setLineDash([]);
}
function fillPath(ctx: CanvasRenderingContext2D, s: PrimStyle, path: () => void, def: string, alpha = 0.15) {
  ctx.globalAlpha = s.opacity ?? alpha;
  ctx.fillStyle = s.fill ?? s.color ?? def;
  ctx.beginPath();
  path();
  ctx.fill();
  ctx.globalAlpha = 1;
}
const poly = (ctx: CanvasRenderingContext2D, pts: P[], close = false) => {
  pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
  if (close) ctx.closePath();
};

/** Renders one primitive. Pure canvas calls; `def` is the theme's default drawing colour. */
export function renderPrimitive(ctx: CanvasRenderingContext2D, g: PaneGeo, s: Primitive, def = "#2563EB") {
  switch (s.kind) {
    case "point":
    case "handle": {
      const q = px(g, s.at);
      const r = s.kind === "handle" ? 4 : s.radius ?? 3;
      ctx.fillStyle = s.kind === "handle" ? "#fff" : s.color ?? def;
      ctx.strokeStyle = s.color ?? def;
      ctx.beginPath();
      ctx.arc(q.x, q.y, r, 0, Math.PI * 2);
      ctx.fill();
      if (s.kind === "handle") ctx.stroke();
      return;
    }
    case "segment":
    case "measure": {
      const a = px(g, s.a), b = px(g, s.b);
      strokePath(ctx, s, () => poly(ctx, [a, b]), def);
      if (s.kind === "measure") {
        const d = s.b.p - s.a.p;
        const pct = s.a.p ? (d / s.a.p) * 100 : NaN;
        label(ctx, `${d >= 0 ? "+" : ""}${d.toFixed(2)} (${Number.isFinite(pct) ? pct.toFixed(2) + "%" : "n/a"})`, (a.x + b.x) / 2, (a.y + b.y) / 2 - 10, s.color ?? def);
      }
      return;
    }
    case "line":
    case "ray": {
      const [a, b] = extendLine(px(g, s.a), px(g, s.b), 0, g.width, s.kind);
      strokePath(ctx, s, () => poly(ctx, [a, b]), def);
      return;
    }
    case "parallel": {
      const a = px(g, s.a), b = px(g, s.b);
      const a2 = px(g, { t: s.a.t, p: s.a.p + s.offset }), b2 = px(g, { t: s.b.t, p: s.b.p + s.offset });
      strokePath(ctx, s, () => { poly(ctx, [a, b]); poly(ctx, [a2, b2]); }, def);
      return;
    }
    case "polygon": {
      const p = s.pts.map((q) => px(g, q));
      fillPath(ctx, s, () => poly(ctx, p, true), def);
      strokePath(ctx, s, () => poly(ctx, p, true), def);
      return;
    }
    case "curve":
    case "price-path": {
      const p = s.pts.map((q) => px(g, q));
      strokePath(ctx, { dash: s.kind === "price-path" ? "dashed" : undefined, ...s }, () => {
        ctx.moveTo(p[0].x, p[0].y);
        if (s.kind === "curve") for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i].x, p[i].y, (p[i].x + p[i + 1].x) / 2, (p[i].y + p[i + 1].y) / 2);
        else for (let i = 1; i < p.length - 1; i++) ctx.lineTo(p[i].x, p[i].y);
        ctx.lineTo(p[p.length - 1].x, p[p.length - 1].y);
      }, def);
      if (s.kind === "price-path" && s.label) label(ctx, s.label, p[p.length - 1].x + 4, p[p.length - 1].y, s.color ?? def);
      return;
    }
    case "arc":
    case "circle": {
      const c = px(g, s.center), e = px(g, s.edge);
      const r = Math.hypot(e.x - c.x, e.y - c.y);
      const [from, to] = s.kind === "arc" ? [s.from, s.to] : [0, Math.PI * 2];
      if (s.kind === "circle" && s.fill) fillPath(ctx, s, () => ctx.arc(c.x, c.y, r, 0, Math.PI * 2), def);
      strokePath(ctx, s, () => ctx.arc(c.x, c.y, r, from, to), def);
      return;
    }
    case "ellipse": {
      const a = px(g, s.a), b = px(g, s.b);
      const path = () => ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
      if (s.fill) fillPath(ctx, s, path, def);
      strokePath(ctx, s, path, def);
      return;
    }
    case "rectangle": {
      const a = px(g, s.a), b = px(g, s.b);
      const path = () => ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      fillPath(ctx, s, path, def);
      strokePath(ctx, s, path, def);
      return;
    }
    case "region":
    case "confidence-band": {
      const u = s.upper.map((q) => px(g, q)), l = s.lower.map((q) => px(g, q)).reverse();
      fillPath(ctx, s, () => poly(ctx, [...u, ...l], true), s.kind === "confidence-band" ? "#9333EA" : def, 0.12);
      if (s.kind === "confidence-band") strokePath(ctx, { ...s, dash: "dotted", width: 1, color: s.color ?? "#9333EA" }, () => { poly(ctx, u); poly(ctx, l); }, def);
      return;
    }
    case "text":
    case "label": {
      const q = px(g, s.at);
      if (s.kind === "label") boxLabel(ctx, s.text, q.x, q.y, s.fill ?? s.color ?? def);
      else {
        ctx.textAlign = s.align ?? "left";
        label(ctx, s.text, q.x, q.y, s.color ?? def);
      }
      return;
    }
    case "price-band": {
      const y0 = g.y(s.from), y1 = g.y(s.to);
      fillPath(ctx, s, () => ctx.rect(0, Math.min(y0, y1), g.width, Math.abs(y1 - y0)), def, 0.1);
      return;
    }
    case "time-band": {
      const x0 = g.x(s.from), x1 = g.x(s.to);
      fillPath(ctx, s, () => ctx.rect(Math.min(x0, x1), g.top, Math.abs(x1 - x0), g.height), def, 0.08);
      return;
    }
    case "histogram-cell":
    case "heatmap-cell": {
      const x0 = g.x(s.t0), x1 = g.x(s.t1), y0 = g.y(s.p0), y1 = g.y(s.p1);
      const a = s.kind === "heatmap-cell" ? s.intensity : s.value / s.max;
      fillPath(ctx, s, () => ctx.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0) * (s.kind === "histogram-cell" ? a : 1), Math.max(1, Math.abs(y1 - y0))), def, 0.15 + 0.7 * a);
      return;
    }
    case "profile-bar": {
      const x0 = g.x(s.anchorT), y0 = g.y(s.p0), y1 = g.y(s.p1);
      const w = (s.value / s.max) * s.widthBars * g.barWidth;
      fillPath(ctx, s, () => ctx.rect(x0, Math.min(y0, y1), w, Math.max(1, Math.abs(y1 - y0) - 1)), def, 0.45);
      return;
    }
    case "trade-marker": {
      const q = px(g, s.at);
      const r = Math.min(18, 3 + Math.sqrt(Math.max(0, s.qty)) * 0.15);
      const color = s.color ?? (s.side === "buy-aggressor" ? "#16A34A" : s.side === "sell-aggressor" ? "#DC2626" : "#94A3B8");
      fillPath(ctx, { ...s, color }, () => ctx.arc(q.x, q.y, r, 0, Math.PI * 2), def, 0.5);
      return;
    }
  }
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
  ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.textAlign = "left";
}
function boxLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, bg: string) {
  ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
  const w = ctx.measureText(text).width + 10;
  ctx.fillStyle = bg;
  ctx.fillRect(x, y - 9, w, 18);
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(text, x + 5, y);
}

const TOL = 6;
const nearPolyline = (pts: P[], q: P) => pts.some((a, i) => i > 0 && distToSegment(q, pts[i - 1], a) <= TOL);

/** Hit test in screen space (pointer `q` in pane pixels). Observed-data cells are hit as rectangles. */
export function hitPrimitive(g: PaneGeo, s: Primitive, q: P): boolean {
  switch (s.kind) {
    case "point":
    case "handle":
    case "text":
    case "label":
    case "trade-marker": {
      const c = px(g, s.at);
      return Math.hypot(c.x - q.x, c.y - q.y) <= (s.kind === "text" || s.kind === "label" ? 14 : 8);
    }
    case "segment":
    case "measure":
      return distToSegment(q, px(g, s.a), px(g, s.b)) <= TOL;
    case "line":
    case "ray": {
      const [a, b] = extendLine(px(g, s.a), px(g, s.b), 0, g.width, s.kind);
      return distToSegment(q, a, b) <= TOL;
    }
    case "parallel":
      return distToSegment(q, px(g, s.a), px(g, s.b)) <= TOL || distToSegment(q, px(g, { t: s.a.t, p: s.a.p + s.offset }), px(g, { t: s.b.t, p: s.b.p + s.offset })) <= TOL;
    case "polygon":
      return pointInPolygon(q, s.pts.map((p) => px(g, p))) || nearPolyline([...s.pts, s.pts[0]].map((p) => px(g, p)), q);
    case "curve":
    case "price-path":
      return nearPolyline(s.pts.map((p) => px(g, p)), q);
    case "arc":
    case "circle": {
      const c = px(g, s.center), e = px(g, s.edge);
      const d = Math.abs(Math.hypot(q.x - c.x, q.y - c.y) - Math.hypot(e.x - c.x, e.y - c.y));
      if (d > TOL) return false;
      if (s.kind === "circle") return true;
      let ang = Math.atan2(q.y - c.y, q.x - c.x);
      if (ang < 0) ang += Math.PI * 2;
      const from = ((s.from % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2), to = ((s.to % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      return from <= to ? ang >= from && ang <= to : ang >= from || ang <= to;
    }
    case "ellipse": {
      const a = px(g, s.a), b = px(g, s.b);
      return distToEllipse(q, a, b) <= TOL;
    }
    case "rectangle": {
      const a = px(g, s.a), b = px(g, s.b);
      return q.x >= Math.min(a.x, b.x) - TOL && q.x <= Math.max(a.x, b.x) + TOL && q.y >= Math.min(a.y, b.y) - TOL && q.y <= Math.max(a.y, b.y) + TOL;
    }
    case "region":
    case "confidence-band":
      return pointInPolygon(q, [...s.upper.map((p) => px(g, p)), ...s.lower.map((p) => px(g, p)).reverse()]);
    case "price-band": {
      const y0 = g.y(s.from), y1 = g.y(s.to);
      return q.y >= Math.min(y0, y1) && q.y <= Math.max(y0, y1);
    }
    case "time-band": {
      const x0 = g.x(s.from), x1 = g.x(s.to);
      return q.x >= Math.min(x0, x1) && q.x <= Math.max(x0, x1);
    }
    case "histogram-cell":
    case "heatmap-cell": {
      const x0 = g.x(s.t0), x1 = g.x(s.t1), y0 = g.y(s.p0), y1 = g.y(s.p1);
      return q.x >= Math.min(x0, x1) && q.x <= Math.max(x0, x1) && q.y >= Math.min(y0, y1) && q.y <= Math.max(y0, y1);
    }
    case "profile-bar": {
      const x0 = g.x(s.anchorT), y0 = g.y(s.p0), y1 = g.y(s.p1);
      return q.x >= x0 && q.x <= x0 + (s.value / s.max) * s.widthBars * g.barWidth && q.y >= Math.min(y0, y1) && q.y <= Math.max(y0, y1);
    }
  }
}
