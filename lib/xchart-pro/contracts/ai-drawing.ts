/**
 * AI drawing contract (B.03.13). AI output is a validated DECLARATIVE action; it is converted to an engine
 * DrawingSpec by deterministic code here. No code strings, no functions, no scripts are accepted or executed.
 * Every action must cite evidence (data points it is derived from) and is marked origin "ai".
 */
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import { VERIFIED_CAPABILITIES, type DataCapability } from "./market-data.ts";
import { unavailable, ok, type Result } from "./provenance.ts";

export const AI_ACTIONS = [
  "draw-trendline", "draw-support-zone", "draw-resistance-zone", "draw-fibonacci", "draw-volume-zone", "draw-oi-zone",
  "draw-liquidity-zone", "draw-gamma-level", "draw-entry", "draw-stop", "draw-target", "draw-forecast",
] as const;
export type AiActionKind = (typeof AI_ACTIONS)[number];

export type AiEvidence = { kind: "bar" | "indicator" | "oi" | "volume" | "chain" | "depth" | "model"; time: number; value: number; label: string };
export type AiDrawingAction = {
  action: AiActionKind;
  /** Anchors (time UTC seconds, price). */
  points: { time: number; price: number }[];
  /** Upper/lower price for zone actions. */
  zone?: { upper: number; lower: number; from: number; to: number };
  evidence: AiEvidence[];
  rationale: string;
  promptId: string;
  promptVersion: string;
};

const NEEDS: Partial<Record<AiActionKind, DataCapability>> = {
  "draw-volume-zone": "volume", "draw-oi-zone": "oi", "draw-liquidity-zone": "depth", "draw-gamma-level": "option-chain",
};
const POINTS: Record<AiActionKind, number> = {
  "draw-trendline": 2, "draw-support-zone": 0, "draw-resistance-zone": 0, "draw-fibonacci": 2, "draw-volume-zone": 0, "draw-oi-zone": 0,
  "draw-liquidity-zone": 0, "draw-gamma-level": 1, "draw-entry": 1, "draw-stop": 1, "draw-target": 1, "draw-forecast": 2,
};
const ZONE = new Set<AiActionKind>(["draw-support-zone", "draw-resistance-zone", "draw-volume-zone", "draw-oi-zone", "draw-liquidity-zone"]);
const COLOR: Record<AiActionKind, string> = {
  "draw-trendline": "#A855F7", "draw-support-zone": "#16A34A", "draw-resistance-zone": "#DC2626", "draw-fibonacci": "#A855F7", "draw-volume-zone": "#EA580C",
  "draw-oi-zone": "#D97706", "draw-liquidity-zone": "#0284C7", "draw-gamma-level": "#8B5CF6", "draw-entry": "#2563EB", "draw-stop": "#DC2626", "draw-target": "#16A34A", "draw-forecast": "#9333EA",
};
const ALLOWED_KEYS = new Set(["action", "points", "zone", "evidence", "rationale", "promptId", "promptVersion"]);
const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** Structural validation; anything that is not plain data of the expected shape is rejected. */
export function validateAiAction(x: unknown): string[] {
  const e: string[] = [];
  if (!x || typeof x !== "object" || Array.isArray(x)) return ["action must be an object"];
  const o = x as AiDrawingAction;
  for (const k of Object.keys(o)) if (!ALLOWED_KEYS.has(k)) e.push(`unexpected field "${k}"`);
  if (JSON.stringify(o).length > 20_000) e.push("action too large");
  if (/function\s*\(|=>|<script|eval\(|new Function|import\(/i.test(JSON.stringify(o))) e.push("code is not accepted in AI drawing actions");
  if (!AI_ACTIONS.includes(o.action)) return [...e, `unknown action ${String(o.action)}`];
  const need = POINTS[o.action];
  if (!Array.isArray(o.points) || o.points.length !== need || !o.points.every((p) => p && fin(p.time) && fin(p.price))) e.push(`${o.action} needs ${need} finite point(s)`);
  if (ZONE.has(o.action)) {
    const z = o.zone;
    if (!z || !fin(z.upper) || !fin(z.lower) || !fin(z.from) || !fin(z.to) || z.upper <= z.lower || z.to <= z.from) e.push("zone needs upper > lower and to > from");
  }
  if (!Array.isArray(o.evidence) || o.evidence.length === 0 || o.evidence.length > 50) e.push("evidence required (1–50 items)");
  else if (!o.evidence.every((v) => v && fin(v.time) && fin(v.value) && typeof v.label === "string" && v.label.length <= 120)) e.push("evidence items need time, value and label");
  if (typeof o.rationale !== "string" || o.rationale.length < 5 || o.rationale.length > 500) e.push("rationale 5–500 characters");
  if (typeof o.promptId !== "string" || typeof o.promptVersion !== "string") e.push("prompt id and version required");
  return e;
}

/**
 * Converts a validated action to an engine drawing. Data-dependent actions are refused (unavailable) when the
 * required capability is not verified, and evidence must lie at or before `asOf` (no future data).
 */
export function aiActionToDrawing(x: unknown, asOf: number, have: ReadonlySet<DataCapability> = VERIFIED_CAPABILITIES): Result<DrawingSpec> {
  const errs = validateAiAction(x);
  if (errs.length) return unavailable(errs, "B.03.13", "invalid AI drawing action");
  const a = x as AiDrawingAction;
  const cap = NEEDS[a.action];
  if (cap && !have.has(cap)) return unavailable([cap], cap === "depth" ? "B.40" : cap === "option-chain" ? "B.42" : "B.03", `${a.action} needs verified ${cap} data`);
  if (a.evidence.some((v) => v.time > asOf)) return unavailable(["evidence"], "B.03.13", "evidence after the chart's last bar (future data)");
  const color = COLOR[a.action];
  const text = `AI · ${a.rationale.slice(0, 80)}`;
  const base = { style: { color, lineStyle: "dashed" as const }, text };
  switch (a.action) {
    case "draw-trendline":
      return ok({ type: "trendline", points: a.points, ...base });
    case "draw-fibonacci":
      return ok({ type: "fib-retracement", points: a.points, ...base });
    case "draw-forecast":
      return ok({ type: "arrow", points: a.points, ...base });
    case "draw-entry":
    case "draw-stop":
    case "draw-target":
    case "draw-gamma-level":
      return ok({ type: "horizontal-line", points: a.points, ...base });
    default: {
      const z = a.zone!;
      return ok({ type: "rectangle", points: [{ time: z.from, price: z.upper }, { time: z.to, price: z.lower }], style: { color, fillOpacity: 0.12, lineStyle: "dashed" }, text });
    }
  }
}
