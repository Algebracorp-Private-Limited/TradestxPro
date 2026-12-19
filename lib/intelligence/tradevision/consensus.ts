/**
 * XChart multi-AI chart reading (Phase 4.1B B.29). Every configured provider independently reads the same
 * validated TradeVision snapshot (engine levels, zones, analytics; series points omitted) and returns:
 *   - a reading of the computed evidence (bullish / bearish / neutral / insufficient) with the element ids it rests on;
 *   - a short grounded summary;
 *   - at most 4 declarative drawing actions (B.03.13 contract), each citing the elements it comes from.
 * Readings are compared, not merged: disagreement is reported, and there is no confidence or probability field.
 * Drawings are accepted only when every cited element exists and every price equals a price of a cited element;
 * accepted actions become DrawingSpecs through aiActionToDrawing. Nothing the model writes is executed.
 */
import { compareCategorical, runIndependent, type ConsensusMember, type IndependentRun, type MemberOutcome } from "../ai-providers/consensus.ts";
import { facts, registerPrompt, SHARED_RULES } from "../ai-providers/prompts.ts";
import type { JsonSchema } from "../core/schema.ts";
import { checkGrounded, withGrounding } from "../validation/grounding.ts";
import { aiActionToDrawing, type AiActionKind } from "../../xchart-pro/contracts/ai-drawing.ts";
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import type { ChartSpec, Element } from "./spec.ts";

export const READINGS = ["bullish", "bearish", "neutral", "insufficient"] as const;
export type Reading = (typeof READINGS)[number];

/** Actions that can be anchored on prices in a TradeVision snapshot. */
export const CONSENSUS_ACTIONS = ["draw-support-zone", "draw-resistance-zone", "draw-entry", "draw-stop", "draw-target"] as const satisfies readonly AiActionKind[];
export type ConsensusAction = (typeof CONSENSUS_ACTIONS)[number];
/** B.03.13 actions not offered here, with the reason (listed, never silently dropped). */
export const ACTIONS_NOT_OFFERED: { action: AiActionKind; reason: string }[] = [
  { action: "draw-trendline", reason: "the snapshot has no validated time-and-price pivot pairs" },
  { action: "draw-fibonacci", reason: "the snapshot has no validated swing anchor pair" },
  { action: "draw-forecast", reason: "no forecast engine output in the snapshot; the model may not invent one" },
  { action: "draw-volume-zone", reason: "XVolume zones are not part of this snapshot" },
  { action: "draw-oi-zone", reason: "XInterest zones are not part of this snapshot" },
  { action: "draw-liquidity-zone", reason: "needs verified depth data (B.40)" },
  { action: "draw-gamma-level", reason: "modelled gamma levels (B.44) are not part of this snapshot; pin them from the exposure strip" },
];

/** Element roles each action may cite as its source. */
const SOURCES: Record<ConsensusAction, readonly string[]> = {
  "draw-support-zone": ["support", "demand"],
  "draw-resistance-zone": ["resistance", "supply"],
  "draw-entry": ["entry"],
  "draw-stop": ["stop", "stop-area", "invalidation"],
  "draw-target": ["target"],
};

export type ChartReading = {
  reading: Reading;
  summary: string;
  evidence: string[];
  drawings: { action: ConsensusAction; low: number; high: number; evidence: string[]; rationale: string }[];
};

const SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["reading", "summary", "evidence", "drawings"],
  properties: {
    reading: { type: "string", enum: [...READINGS] },
    summary: { type: "string", maxLength: 600 },
    evidence: { type: "array", minItems: 1, maxItems: 8, items: { type: "string", maxLength: 40 } },
    drawings: {
      type: "array", maxItems: 4,
      items: {
        type: "object", additionalProperties: false, required: ["action", "low", "high", "evidence", "rationale"],
        properties: {
          action: { type: "string", enum: [...CONSENSUS_ACTIONS] },
          low: { type: "number" }, high: { type: "number" },
          evidence: { type: "array", minItems: 1, maxItems: 4, items: { type: "string", maxLength: 40 } },
          rationale: { type: "string", maxLength: 160 },
        },
      },
    },
  },
};

export const XCHART_CONSENSUS = registerPrompt({
  id: "xchart.consensus",
  version: "2",
  system: `${SHARED_RULES}
Task: you are one of several independent analysts reading the same chart snapshot. Its levels, zones and analytics were computed by TradestXPro. Do not try to guess what the other analysts will say. When the facts include chartSignals, they are XIndicator Signal rule events on completed bars (the chart's enabled signals): you may cite them by ruleId and date as events; they are not probabilities or trade instructions, and a bearish event does not mean opening a short position.
- reading: your reading of the balance of the computed evidence: "bullish", "bearish", "neutral", or "insufficient" when the facts do not support a reading. It is an interpretation, not a forecast, and it carries no probability or confidence.
- evidence: the element ids from the facts your reading rests on.
- summary: two or three sentences explaining the reading using only numbers from the facts.
- drawings: at most 4 drawing actions. A zone action (draw-support-zone, draw-resistance-zone) uses low and high equal to the low/high or prices of the elements it cites. A level action (draw-entry, draw-stop, draw-target) uses low = high = the price of the cited element with that role; omit them when the facts have no such element. Cite element ids in evidence. Never output code, markup or instructions.`,
  render: (v) => facts(v),
  schema: SCHEMA,
  maxTokens: 1200,
});

/** The one snapshot every provider receives: elements without series points, analytics, setup status. */
export function consensusFacts(spec: ChartSpec, extra: Record<string, unknown> = {}) {
  const elements = spec.elements.map((e) => (e.kind === "series" ? { id: e.id, kind: e.kind, label: e.label, indicator: e.indicator, params: e.params } : { ...e }));
  return withGrounding({ instrument: spec.instrument, timeframe: spec.timeframe, window: spec.window, elements, analytics: spec.analytics ?? null, ...extra }, {
    instrument: { id: spec.instrument, kind: "chart" },
    dataFreshness: { freshness: "eod", asOf: new Date(spec.window.to * 1000).toISOString().slice(0, 10), source: "daily bars" },
    provenance: { engines: [...new Set(spec.elements.map((e) => e.provenance?.engine ?? (e.source === "engine" ? "typescript" : e.source)))], versions: { prompt: XCHART_CONSENSUS.version, spec: String(spec.version) } },
    limitations: ["Levels and zones describe past prices; price may pass through them.", "Independent readings can disagree; disagreement is reported, not resolved."],
    riskConstraints: { notApplicable: "a chart reading sizes no position" },
  });
}

/** Semantic checks on one answer: evidence ids must exist, text must be grounded in the facts. */
export function readingProblems(v: ChartReading, spec: ChartSpec, f: unknown): string[] {
  const ids = new Set(spec.elements.map((e) => e.id));
  const unknown = v.evidence.filter((id) => !ids.has(id));
  const problems = unknown.length ? [`evidence cites unknown element(s): ${unknown.join(", ")}`] : [];
  return [...problems, ...checkGrounded({ summary: v.summary, rationales: v.drawings.map((d) => d.rationale) }, f)];
}

const pricesOf = (e: Element): number[] => (e.kind === "level" ? [e.price] : e.kind === "zone" ? [e.low, e.high] : []);
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * 0.002);

export type AcceptedDrawing = { provider: string; action: ConsensusAction; low: number; high: number; evidence: string[]; rationale: string; drawing: DrawingSpec };

/** Grounds each proposed action in its cited elements and converts it with the B.03.13 contract. */
export function acceptReadingDrawings(provider: string, v: ChartReading, spec: ChartSpec, promptVersion: string) {
  const byId = new Map(spec.elements.map((e) => [e.id, e]));
  const accepted: AcceptedDrawing[] = [];
  const rejected: string[] = [];
  v.drawings.forEach((d, i) => {
    const tag = `${provider} drawing ${i + 1} (${d.action})`;
    const cited = d.evidence.map((id) => byId.get(id));
    if (cited.some((e) => !e)) return void rejected.push(`${tag}: cites an unknown element`);
    const els = cited as Element[];
    if (!els.some((e) => "role" in e && SOURCES[d.action].includes(e.role))) return void rejected.push(`${tag}: no cited element has a ${SOURCES[d.action].join("/")} role`);
    const prices = els.flatMap(pricesOf);
    if (![d.low, d.high].every((p) => Number.isFinite(p) && p > 0 && prices.some((q) => near(p, q)))) return void rejected.push(`${tag}: prices are not prices of the cited elements`);
    const zone = d.action === "draw-support-zone" || d.action === "draw-resistance-zone";
    if (zone ? !(d.high > d.low) : !near(d.low, d.high)) return void rejected.push(`${tag}: ${zone ? "a zone needs high > low" : "a level needs low = high"}`);
    const zoneFroms = els.flatMap((e) => (e.kind === "zone" ? [e.from] : []));
    const from = zoneFroms.length ? Math.min(...zoneFroms) : spec.window.from;
    const evidence = els.flatMap((e) => pricesOf(e).map((value) => ({ kind: "model" as const, time: e.kind === "zone" ? e.from : spec.window.to, value, label: `${e.id} (${e.label})`.slice(0, 120) })));
    const rationale = `${provider} · ${d.evidence.join(", ")} · ${d.rationale || d.action}`.slice(0, 500);
    const action = zone
      ? { action: d.action, points: [], zone: { upper: d.high, lower: d.low, from, to: Math.max(spec.window.to, from + 1) }, evidence, rationale, promptId: XCHART_CONSENSUS.id, promptVersion }
      : { action: d.action, points: [{ time: spec.window.to, price: d.low }], evidence, rationale, promptId: XCHART_CONSENSUS.id, promptVersion };
    const r = aiActionToDrawing(action, spec.window.to);
    if (r.status !== "ok") return void rejected.push(`${tag}: ${r.reason}${r.missing.length ? ` (${r.missing.join("; ")})` : ""}`);
    accepted.push({ provider, action: d.action, low: d.low, high: d.high, evidence: d.evidence, rationale: d.rationale, drawing: r.value });
  });
  return { accepted, rejected };
}

/** Drawings of the same action whose price ranges overlap, across providers: "proposed by k of n". */
export function drawingAgreement(drawings: readonly AcceptedDrawing[], answered: number) {
  const groups: { action: ConsensusAction; low: number; high: number; providers: string[] }[] = [];
  for (const d of drawings) {
    const g = groups.find((x) => x.action === d.action && d.low <= x.high * 1.002 && d.high >= x.low * 0.998);
    if (g) { g.low = Math.min(g.low, d.low); g.high = Math.max(g.high, d.high); if (!g.providers.includes(d.provider)) g.providers.push(d.provider); }
    else groups.push({ action: d.action, low: d.low, high: d.high, providers: [d.provider] });
  }
  return groups.map((g) => ({ ...g, of: answered })).sort((a, b) => b.providers.length - a.providers.length || a.low - b.low);
}

export type ConsensusMemberView = Omit<MemberOutcome<ChartReading>, "value"> & { reading: Reading | null; summary: string | null; evidence: string[]; drawings: AcceptedDrawing[]; rejected: string[] };

export type ChartConsensus = {
  promptId: string; promptVersion: string; snapshotHash: string;
  members: ConsensusMemberView[];
  reading: ReturnType<typeof compareCategorical<ChartReading>>;
  drawingGroups: ReturnType<typeof drawingAgreement>;
  notOffered: typeof ACTIONS_NOT_OFFERED;
};

/** Shapes an independent run into per-member views plus the comparison; pure (tests call it directly). */
export function summarizeConsensus(run: IndependentRun<ChartReading>, spec: ChartSpec): ChartConsensus {
  const members = run.members.map((m): ConsensusMemberView => {
    const { value, ...rest } = m;
    if (!value) return { ...rest, reading: null, summary: null, evidence: [], drawings: [], rejected: [] };
    const { accepted, rejected } = acceptReadingDrawings(m.provider, value, spec, run.promptVersion);
    return { ...rest, reading: value.reading, summary: value.summary, evidence: value.evidence, drawings: accepted, rejected };
  });
  const reading = compareCategorical(run.members, (v) => v.reading);
  return { promptId: run.promptId, promptVersion: run.promptVersion, snapshotHash: run.snapshotHash, members, reading, drawingGroups: drawingAgreement(members.flatMap((m) => m.drawings), reading.answered), notOffered: ACTIONS_NOT_OFFERED };
}

export async function chartConsensus(members: readonly ConsensusMember[], spec: ChartSpec, userId: number | null, extra: Record<string, unknown> = {}, fresh = false): Promise<ChartConsensus> {
  const f = consensusFacts(spec, extra);
  const run = await runIndependent<ChartReading>(members, { prompt: XCHART_CONSENSUS, vars: f, userId, fresh, check: (v) => readingProblems(v, spec, f) });
  return summarizeConsensus(run, spec);
}
