/**
 * XChart PRO annotations, icons and emojis (B.14), on the single SDK drawing engine.
 *
 * All text is drawn with canvas `fillText` (never parsed as HTML). Text is limited to 500 characters by the engine's
 * validation; boxes wrap words to a fixed width and show at most a fixed number of lines with an ellipsis.
 *
 * The icon set is original: each icon is a short list of path commands (M, L, Q, C, Z on a 16 × 16 grid) drawn by
 * this file, with no font, image or third-party asset.
 *
 * Methodology: docs/project/XCHART_ANNOTATIONS_METHODOLOGY.md.
 */
import { distToSegment, type P } from "../../xchart-sdk/drawings/geometry.ts";
import { toolKit, type ToolEnv, type ToolSpec } from "../../xchart-sdk/drawings/tools.ts";
import type { DrawingData } from "../../xchart-sdk/drawings/types.ts";

const { stroke, fill, label, TOL } = toolKit;

// ---------------------------------------------------------------- text layout
export const NOTE_WIDTH = 220;
export const NOTE_LINES = 8;
/**
 * Greedy word wrap: explicit newlines start a new line; words longer than the width are broken by character. At most
 * `maxLines` lines; when text is cut, the last line ends with an ellipsis.
 */
export function wrapText(text: string, maxWidth: number, maxLines: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  let cut = false;
  for (const para of text.split(/\r?\n/)) {
    let cur = "";
    const push = (s: string) => { if (out.length < maxLines) out.push(s); else cut = true; };
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = cur ? `${cur} ${word}` : word;
      if (measure(next) <= maxWidth) { cur = next; continue; }
      if (cur) push(cur);
      cur = "";
      // Break an over-long word by character.
      let piece = "";
      for (const ch of Array.from(word)) {
        if (measure(piece + ch) > maxWidth && piece) { push(piece); piece = ch; } else piece += ch;
      }
      cur = piece;
    }
    push(cur);
    if (cut) break;
  }
  if (cut || out.length > maxLines) {
    const last = out.slice(0, maxLines);
    let l = last[last.length - 1] ?? "";
    while (l && measure(`${l}…`) > maxWidth) l = Array.from(l).slice(0, -1).join("");
    last[last.length - 1] = `${l}…`;
    return last;
  }
  return out;
}

type Box = { x: number; y: number; w: number; h: number; lines: string[]; lh: number };
const fontPx = (d: DrawingData, def = 12) => d.style.fontSize ?? def;
function layout(env: ToolEnv, d: DrawingData, text: string, maxW = NOTE_WIDTH, maxLines = NOTE_LINES): Omit<Box, "x" | "y"> {
  const fs = fontPx(d);
  env.ctx.font = `${fs}px ui-sans-serif, system-ui, sans-serif`;
  const m = (s: string) => env.ctx.measureText(s).width;
  const lines = wrapText(text, maxW, maxLines, m);
  const lh = Math.round(fs * 1.35);
  return { lines, lh, w: Math.max(24, ...lines.map(m)) + 12, h: lines.length * lh + 8 };
}
function drawBox(env: ToolEnv, d: DrawingData, b: Box, path?: () => void) {
  const shape = path ?? (() => (env.ctx.roundRect ? env.ctx.roundRect(b.x, b.y, b.w, b.h, 5) : env.ctx.rect(b.x, b.y, b.w, b.h)));
  fill(env, d, shape, d.style.fillOpacity ?? 0.92, d.style.fillColor ?? env.bg);
  stroke(env, { ...d, style: { ...d.style, lineStyle: "solid" } }, shape, 1);
  const ctx = env.ctx;
  ctx.font = `${fontPx(d)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = d.style.textColor ?? env.text;
  b.lines.forEach((l, k) => ctx.fillText(l, b.x + 6, b.y + 4 + b.lh * (k + 0.5)));
}
const inBox = (p: P, b: { x: number; y: number; w: number; h: number }) => p.x >= b.x - 2 && p.x <= b.x + b.w + 2 && p.y >= b.y - 2 && p.y <= b.y + b.h + 2;

// ---------------------------------------------------------------- note
/** Note: a pin at the anchor and a wrapped text box beside it. */
function noteBox(env: ToolEnv, a: P, d: DrawingData): Box {
  const l = layout(env, d, d.text || "Note");
  return { ...l, x: a.x + 12, y: a.y - 22 - l.h };
}
export const noteTool: ToolSpec = {
  anchors: 1,
  render(env, [a], d) {
    const b = noteBox(env, a, d);
    stroke(env, d, () => { env.ctx.moveTo(a.x, a.y); env.ctx.lineTo(b.x + 6, b.y + b.h); }, 1);
    fill(env, d, () => env.ctx.arc(a.x, a.y, 4, 0, 2 * Math.PI), 1, d.style.color ?? env.color);
    drawBox(env, d, b);
  },
  hit: (env, [a], p, d) => Math.hypot(p.x - a.x, p.y - a.y) <= TOL || inBox(p, noteBox(env, a, d)),
};

// ---------------------------------------------------------------- price note
/** Price note: anchor A at a price, a leader line to a label at B that shows A's price (and the text, when set). */
function priceNoteBox(env: ToolEnv, [a, b]: P[], d: DrawingData): Box {
  const text = `${env.fmt(d.points[0].price)}${d.text ? `\n${d.text}` : ""}`;
  const l = layout(env, d, text, NOTE_WIDTH, 4);
  return { ...l, x: b.x >= a.x ? b.x : b.x - l.w, y: b.y - l.h / 2 };
}
export const priceNoteTool: ToolSpec = {
  anchors: 2,
  render(env, pts, d) {
    const [a, b] = pts, box = priceNoteBox(env, pts, d);
    stroke(env, d, () => { env.ctx.moveTo(a.x, a.y); env.ctx.lineTo(b.x, b.y); });
    fill(env, d, () => env.ctx.arc(a.x, a.y, 3.5, 0, 2 * Math.PI), 1, d.style.color ?? env.color);
    drawBox(env, d, box);
  },
  hit: (env, pts, p, d) => distToSegment(p, pts[0], pts[1]) <= TOL || inBox(p, priceNoteBox(env, pts, d)),
};

// ---------------------------------------------------------------- comment
/** Comment: a speech bubble whose tail points at the anchor. */
function commentBox(env: ToolEnv, a: P, d: DrawingData): Box {
  const l = layout(env, d, d.text || "Comment");
  return { ...l, x: a.x - 14, y: a.y - 14 - l.h };
}
export function bubblePath(b: { x: number; y: number; w: number; h: number }, tip: P): P[] {
  const bx = b.x, by = b.y, bw = b.w, bh = b.h;
  const t0 = Math.min(Math.max(tip.x + 6, bx + 6), bx + bw - 6), t1 = Math.min(t0 + 12, bx + bw - 2);
  return [{ x: bx, y: by }, { x: bx + bw, y: by }, { x: bx + bw, y: by + bh }, { x: t1, y: by + bh }, tip, { x: t0, y: by + bh }, { x: bx, y: by + bh }];
}
export const commentTool: ToolSpec = {
  anchors: 1,
  render(env, [a], d) {
    const b = commentBox(env, a, d), pg = bubblePath(b, a);
    drawBox(env, d, b, () => { pg.forEach((q, j) => (j ? env.ctx.lineTo(q.x, q.y) : env.ctx.moveTo(q.x, q.y))); env.ctx.closePath(); });
  },
  hit: (env, [a], p, d) => inBox(p, commentBox(env, a, d)) || Math.hypot(p.x - a.x, p.y - a.y) <= TOL,
};

// ---------------------------------------------------------------- signpost
/**
 * Signpost: attached to the anchor's bar. The post starts at the bar's high when the anchor price is at or above the
 * bar's midpoint and at its low otherwise, and rises (or drops) 40 px to a sign with the text. Off the loaded bars the
 * post starts at the anchor price.
 */
export function signpostBase(env: ToolEnv, d: DrawingData): { price: number; above: boolean } {
  const a = d.points[0], { bars } = env.ohlcv(a, a);
  const bar = bars[0];
  if (!bar) return { price: a.price, above: true };
  const above = a.price >= (bar.h + bar.l) / 2;
  return { price: above ? bar.h : bar.l, above };
}
function signpostGeom(env: ToolEnv, a: P, d: DrawingData) {
  const base = signpostBase(env, d), y0 = env.yOf(base.price), s = base.above ? -1 : 1;
  const l = layout(env, d, d.text || "Signpost", 160, 3);
  const y1 = y0 + s * 40;
  return { y0, y1, box: { ...l, x: a.x - l.w / 2, y: base.above ? y1 - l.h : y1 } as Box };
}
export const signpostTool: ToolSpec = {
  anchors: 1,
  render(env, [a], d) {
    const g = signpostGeom(env, a, d);
    stroke(env, d, () => { env.ctx.moveTo(a.x, g.y0); env.ctx.lineTo(a.x, g.y1); });
    fill(env, d, () => env.ctx.arc(a.x, g.y0, 3, 0, 2 * Math.PI), 1, d.style.color ?? env.color);
    drawBox(env, d, g.box);
  },
  hit: (env, [a], p, d) => { const g = signpostGeom(env, a, d); return inBox(p, g.box) || (Math.abs(p.x - a.x) <= TOL && p.y >= Math.min(g.y0, g.y1) - TOL && p.y <= Math.max(g.y0, g.y1) + TOL); },
};

// ---------------------------------------------------------------- flag
/** Flag mark: a pole standing on the anchor with a pennant; text (if any) beside the pennant. */
export function flagShape(a: P, size: number): { pole: [P, P]; pennant: P[] } {
  const top = { x: a.x, y: a.y - size * 2 };
  return { pole: [a, top], pennant: [top, { x: a.x + size * 1.3, y: top.y + size * 0.45 }, { x: a.x, y: top.y + size * 0.9 }] };
}
const flagSize = (d: DrawingData) => Math.max(8, fontPx(d) * 1.1);
export const flagTool: ToolSpec = {
  anchors: 1,
  render(env, [a], d) {
    const f = flagShape(a, flagSize(d));
    stroke(env, { ...d, style: { ...d.style, lineStyle: "solid" } }, () => { env.ctx.moveTo(f.pole[0].x, f.pole[0].y); env.ctx.lineTo(f.pole[1].x, f.pole[1].y); }, 1.5);
    fill(env, d, () => { f.pennant.forEach((q, j) => (j ? env.ctx.lineTo(q.x, q.y) : env.ctx.moveTo(q.x, q.y))); env.ctx.closePath(); }, 0.95, d.style.color ?? env.color);
    if (d.text) label(env, d, d.text, a.x + flagSize(d) * 1.5, f.pennant[1].y, "left");
  },
  hit: (_env, [a], p, d) => { const s = flagSize(d); return p.x >= a.x - TOL && p.x <= a.x + s * 1.3 + TOL && p.y >= a.y - s * 2 - TOL && p.y <= a.y + TOL; },
};

// ---------------------------------------------------------------- icons
/** Original icon set on a 16 × 16 grid. Commands: M x y, L x y, Q cx cy x y, C c1x c1y c2x c2y x y, Z. */
export const ICONS: Readonly<Record<string, { label: string; path: string; filled: boolean }>> = {
  star: { label: "Star", filled: true, path: "M8 1L10 6L15 6L11 9.5L12.5 15L8 11.8L3.5 15L5 9.5L1 6L6 6Z" },
  heart: { label: "Heart", filled: true, path: "M8 14L2 8C0 6 1 2 4.5 2C6.5 2 7.5 3.5 8 4.5C8.5 3.5 9.5 2 11.5 2C15 2 16 6 14 8Z" },
  check: { label: "Check", filled: false, path: "M2 8.5L6 12.5L14 3.5" },
  cross: { label: "Cross", filled: false, path: "M3 3L13 13M13 3L3 13" },
  alert: { label: "Warning", filled: false, path: "M8 1.5L15 14.5L1 14.5ZM8 6L8 10M8 12L8 12.6" },
  info: { label: "Info", filled: false, path: "M8 1C12 1 15 4 15 8C15 12 12 15 8 15C4 15 1 12 1 8C1 4 4 1 8 1ZM8 7L8 12M8 4.2L8 4.8" },
  question: { label: "Question", filled: false, path: "M5 5.5C5 3.5 6.5 2.5 8 2.5C9.5 2.5 11 3.5 11 5.2C11 7.5 8 7.5 8 10M8 12.8L8 13.4" },
  bell: { label: "Bell", filled: false, path: "M3 12L13 12L12 10.5L12 7C12 4.5 10.5 3 8 3C5.5 3 4 4.5 4 7L4 10.5ZM6.5 14L9.5 14" },
  pin: { label: "Pin", filled: false, path: "M8 15L8 10M4 10L12 10L10.5 7L10.5 2L5.5 2L5.5 7Z" },
  bolt: { label: "Bolt", filled: true, path: "M9.5 1L3 9L7.5 9L6.5 15L13 7L8.5 7Z" },
  target: { label: "Target", filled: false, path: "M8 1.5C11.6 1.5 14.5 4.4 14.5 8C14.5 11.6 11.6 14.5 8 14.5C4.4 14.5 1.5 11.6 1.5 8C1.5 4.4 4.4 1.5 8 1.5ZM8 5C9.7 5 11 6.3 11 8C11 9.7 9.7 11 8 11C6.3 11 5 9.7 5 8C5 6.3 6.3 5 8 5Z" },
  eye: { label: "Eye", filled: false, path: "M1 8Q8 1 15 8Q8 15 1 8ZM8 6.2C9 6.2 9.8 7 9.8 8C9.8 9 9 9.8 8 9.8C7 9.8 6.2 9 6.2 8C6.2 7 7 6.2 8 6.2Z" },
  lock: { label: "Lock", filled: false, path: "M3 7L13 7L13 15L3 15ZM5 7L5 5C5 3 6.3 2 8 2C9.7 2 11 3 11 5L11 7" },
  clock: { label: "Clock", filled: false, path: "M8 1.5C11.6 1.5 14.5 4.4 14.5 8C14.5 11.6 11.6 14.5 8 14.5C4.4 14.5 1.5 11.6 1.5 8C1.5 4.4 4.4 1.5 8 1.5ZM8 4L8 8L11 10" },
  calendar: { label: "Calendar", filled: false, path: "M2 3L14 3L14 14L2 14ZM2 6.5L14 6.5M5 1.5L5 4.5M11 1.5L11 4.5" },
  "arrow-up-circle": { label: "Up", filled: false, path: "M8 1.5C11.6 1.5 14.5 4.4 14.5 8C14.5 11.6 11.6 14.5 8 14.5C4.4 14.5 1.5 11.6 1.5 8C1.5 4.4 4.4 1.5 8 1.5ZM8 12L8 4.5M5 7.5L8 4.5L11 7.5" },
  "arrow-down-circle": { label: "Down", filled: false, path: "M8 1.5C11.6 1.5 14.5 4.4 14.5 8C14.5 11.6 11.6 14.5 8 14.5C4.4 14.5 1.5 11.6 1.5 8C1.5 4.4 4.4 1.5 8 1.5ZM8 4L8 11.5M5 8.5L8 11.5L11 8.5" },
  plus: { label: "Plus", filled: false, path: "M8 2L8 14M2 8L14 8" },
  minus: { label: "Minus", filled: false, path: "M2 8L14 8" },
  "flag-icon": { label: "Flag", filled: false, path: "M3 15L3 1.5M3 2L13 2L10.5 5.5L13 9L3 9" },
  diamond: { label: "Diamond", filled: true, path: "M8 1L15 8L8 15L1 8Z" },
  circle: { label: "Dot", filled: true, path: "M8 3C10.8 3 13 5.2 13 8C13 10.8 10.8 13 8 13C5.2 13 3 10.8 3 8C3 5.2 5.2 3 8 3Z" },
  square: { label: "Square", filled: true, path: "M3 3L13 3L13 13L3 13Z" },
  news: { label: "News", filled: false, path: "M2 2.5L12 2.5L12 13.5L2 13.5ZM12 5.5L14.5 5.5L14.5 12C14.5 13 13.8 13.5 13 13.5L12 13.5M4 5L10 5M4 7.5L10 7.5M4 10L8 10" },
};
export const ICON_NAMES = Object.keys(ICONS);
export const DEFAULT_ICON = "star";

type Cmd = { op: "M" | "L" | "Q" | "C" | "Z"; v: number[] };
const ARITY: Record<Cmd["op"], number> = { M: 2, L: 2, Q: 4, C: 6, Z: 0 };
/** Parses the icon path subset; throws on anything else (the icon table is fixed, so a failure is a programming error). */
export function parseIconPath(path: string): Cmd[] {
  const tok = path.match(/[MLQCZ]|-?\d*\.?\d+/g) ?? [];
  const out: Cmd[] = [];
  let k = 0;
  while (k < tok.length) {
    const op = tok[k++] as Cmd["op"];
    if (!(op in ARITY)) throw new Error(`Bad icon path token ${op}`);
    const v = tok.slice(k, k + ARITY[op]).map(Number);
    if (v.length !== ARITY[op] || v.some((x) => !Number.isFinite(x))) throw new Error(`Bad icon path near ${op}`);
    k += ARITY[op];
    out.push({ op, v });
  }
  return out;
}
const PARSED = new Map(ICON_NAMES.map((n) => [n, parseIconPath(ICONS[n].path)]));
const iconSize = (d: DrawingData) => Math.max(10, fontPx(d, 16) * 1.5);
function tracePath(ctx: CanvasRenderingContext2D, cmds: Cmd[], x0: number, y0: number, s: number) {
  const X = (v: number) => x0 + v * s, Y = (v: number) => y0 + v * s;
  for (const { op, v } of cmds) {
    if (op === "M") ctx.moveTo(X(v[0]), Y(v[1]));
    else if (op === "L") ctx.lineTo(X(v[0]), Y(v[1]));
    else if (op === "Q") ctx.quadraticCurveTo(X(v[0]), Y(v[1]), X(v[2]), Y(v[3]));
    else if (op === "C") ctx.bezierCurveTo(X(v[0]), Y(v[1]), X(v[2]), Y(v[3]), X(v[4]), Y(v[5]));
    else ctx.closePath();
  }
}
export const iconTool: ToolSpec = {
  anchors: 1,
  render(env, [a], d) {
    const size = iconSize(d), s = size / 16, x0 = a.x - size / 2, y0 = a.y - size / 2;
    const name = d.style.icon && PARSED.has(d.style.icon) ? d.style.icon : null;
    if (!name) {
      // Unknown icon name (e.g. from a newer client): a neutral placeholder, never a guess.
      stroke(env, d, () => env.ctx.rect(x0, y0, size, size), 1);
      return;
    }
    const def = ICONS[name], cmds = PARSED.get(name)!;
    if (def.filled) fill(env, d, () => tracePath(env.ctx, cmds, x0, y0, s), 1, d.style.color ?? env.color);
    else stroke(env, { ...d, style: { ...d.style, lineStyle: "solid" } }, () => tracePath(env.ctx, cmds, x0, y0, s), Math.max(1.2, size / 12));
    if (d.text) label(env, d, d.text, a.x + size / 2 + 4, a.y, "left");
  },
  hit: (_env, [a], p, d) => { const h = iconSize(d) / 2 + 2; return Math.abs(p.x - a.x) <= h && Math.abs(p.y - a.y) <= h; },
};

// ---------------------------------------------------------------- emoji
/** Curated emoji palette for the picker; any single emoji (one grapheme, Extended_Pictographic) is accepted. */
export const EMOJI_PALETTE = ["🚀", "📈", "📉", "🔥", "⚠️", "✅", "❌", "⭐", "💡", "🎯", "🔔", "📌", "💰", "🐂", "🐻", "⏰", "📰", "🤔", "👀", "🏁"];
export const DEFAULT_EMOJI = "⭐";
/** True when `s` is one emoji: a flag (two regional indicators) or a pictographic sequence of at most 8 code points (ZWJ, variation selectors, skin tones). */
export function isEmoji(s: string | undefined): s is string {
  if (!s) return false;
  const cps = Array.from(s);
  if (cps.length > 8) return false;
  if (/^\p{Regional_Indicator}{2}$/u.test(s)) return true; // flag
  if (!/\p{Extended_Pictographic}/u.test(s)) return false;
  return cps.every((c) => /[\p{Extended_Pictographic}\p{Emoji_Modifier}‍️⃣#*0-9\u{1f1e6}-\u{1f1ff}\u{e0020}-\u{e007f}]/u.test(c));
}
const emojiSize = (d: DrawingData) => Math.max(10, fontPx(d, 20) * 1.2);
export const emojiTool: ToolSpec = {
  anchors: 1,
  render(env, [a], d) {
    const glyph = isEmoji(d.text) ? d.text : DEFAULT_EMOJI;
    const ctx = env.ctx;
    ctx.font = `${emojiSize(d)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = env.text;
    ctx.fillText(glyph, a.x, a.y);
  },
  hit: (_env, [a], p, d) => { const h = emojiSize(d) / 2 + 2; return Math.abs(p.x - a.x) <= h && Math.abs(p.y - a.y) <= h; },
};

export const ANNOTATION_TOOLS: Record<string, ToolSpec> = {
  note: noteTool,
  "price-note": priceNoteTool,
  comment: commentTool,
  signpost: signpostTool,
  flag: flagTool,
  icon: iconTool,
  emoji: emojiTool,
};
