/**
 * The explanation under the XChart for an NSE stock or index. Every number is computed by deterministic code:
 * movement and historical-volatility ranges (lib/xchart-pro/explain.ts), trend and the trade setup from the existing
 * equity setup engine (analyzeEquity, which reads the regime engine). The AI only turns those facts into plain
 * sentences, on an explicit request; its text passes the grounding check, and the deterministic text is used when the
 * AI is unavailable or its answer fails the check. Trade-plan levels are left out when actionable output is off.
 */
import type { AIClient, AIResult } from "../ai-providers/client.ts";
import { facts, registerPrompt, SHARED_RULES } from "../ai-providers/prompts.ts";
import type { JsonSchema } from "../core/schema.ts";
import { checkGrounded, withGrounding } from "../validation/grounding.ts";
import type { EquitySetup } from "./setup.ts";
import { RANGE_NOTE, type Movement, type PriceRange } from "../../xchart-pro/explain.ts";

export type ExplainText = { summary: string; points: string[] };
export type ExplainInput = {
  instrument: string; name: string; kind: "equity" | "index"; asOf: string | null; freshness: string | null; source: string;
  movement: Movement; ranges: PriceRange[]; setup: EquitySetup | null; actionable: boolean;
};

const SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["summary", "points"],
  properties: {
    summary: { type: "string", maxLength: 700 },
    points: { type: "array", maxItems: 6, items: { type: "string", maxLength: 240 } },
  },
};

export const XCHART_EXPLAIN = registerPrompt({
  id: "xchart.explain",
  version: "1",
  system: `${SHARED_RULES}
Task: explain this stock or index chart to a retail reader in plain words. Cover, from the facts only: the recent movement (changes over the listed periods and the position in the 52-week range), the trend reading and its main evidence, the setup status, and, only when the facts contain them, the entry zone, stop and targets with the condition that confirms and the one that invalidates the setup. Explain the price ranges as how far the price has typically moved over the horizon, quoting the observed coverage; never call a range a forecast, a probability or a chance of profit. If the status is NO TRADE, WAIT FOR CONFIRMATION or the data is insufficient, say so plainly. A short setup is an analytical reading, not advice to short. summary: two or three sentences. points: up to six short sentences.`,
  render: (v) => facts(v),
  schema: SCHEMA,
  maxTokens: 900,
});

const r2 = (v: number) => Math.round(v * 100) / 100;

/** The facts the model receives (and the grounding check reads). */
export function explainFacts(i: ExplainInput) {
  const s = i.setup;
  const plan = s && i.actionable && s.entry
    ? { entryZone: s.entry, confirmation: s.confirmation, stop: s.stop, targets: s.targets, invalidation: s.invalidation, rewardRisk: s.rewardRisk }
    : null;
  return withGrounding({
    instrument: i.instrument, name: i.name, kind: i.kind, asOf: i.asOf,
    movement: i.movement,
    trend: s?.regime ? { reading: s.regime.primary, flags: s.regime.flags, confidence: s.regime.confidence, evidence: s.regime.evidence.slice(0, 6).map((e) => ({ label: e.label, value: e.value, detail: e.detail })) } : null,
    setup: s ? { status: s.status, setup: s.setup, direction: s.direction, reasonsToAvoid: s.reasonsToAvoid.slice(0, 4), missing: s.missing } : null,
    plan,
    planWithheld: !!(s?.entry && !i.actionable),
    priceRanges: i.ranges.map((r) => ({ horizonDays: r.horizonDays, nominalLevelPct: r.level * 100, low: r.low, high: r.high, observedCoveragePct: r.coverage?.pct ?? null, windows: r.coverage?.windows ?? null })),
  }, {
    instrument: { id: i.instrument, name: i.name, kind: i.kind },
    dataFreshness: { freshness: i.freshness, asOf: i.asOf, source: i.source },
    provenance: { engines: ["typescript"], versions: { prompt: XCHART_EXPLAIN.version, setup: "equity.setup" } },
    limitations: [RANGE_NOTE, "The trend reading and setup are rule-based readings of past prices."],
    riskConstraints: { notApplicable: "an explanation sizes no position" },
  });
}

const pct = (v: number | null) => (v === null ? "n/a" : `${v >= 0 ? "+" : ""}${v}%`);

/** Plain-language text built from the same facts, used without AI or when the AI answer is rejected. */
export function deterministicExplain(i: ExplainInput): ExplainText {
  const m = i.movement, s = i.setup;
  const ch = m.changes.filter((c) => c.pct !== null).map((c) => `${c.label} ${pct(c.pct)}`).join(", ");
  const pos = m.range52w ? ` It closed ${r2(m.range52w.positionPct)}% of the way up its 52-week range (${m.range52w.low} to ${m.range52w.high}).` : "";
  const trend = s?.regime ? `Trend reading: ${s.regime.primary.toLowerCase()} (${s.regime.confidence} confidence).` : "No trend reading: not enough history.";
  const points: string[] = [];
  if (s) {
    points.push(`Setup: ${s.status}${s.setup ? ` (${s.setup})` : ""}.${s.reasonsToAvoid.length ? ` ${s.reasonsToAvoid[0]}.` : ""}`);
    if (s.entry && i.actionable) {
      points.push(`Entry zone ${s.entry.low} to ${s.entry.high}${s.confirmation ? `; confirmation: ${s.confirmation}` : ""}.`);
      if (s.stop !== null) points.push(`Stop ${s.stop}${s.invalidation ? `; invalidation: ${s.invalidation}` : ""}.`);
      if (s.targets.length) points.push(`Targets: ${s.targets.map((t) => `${t.label} ${t.price}`).join(", ")}.`);
    } else if (s.entry) points.push("Entry, stop and targets are restricted until regulatory and licensing review is complete.");
  }
  for (const r of i.ranges.filter((x) => x.level === 0.68)) {
    points.push(`Over ${r.horizonDays} sessions the price has typically stayed within ${r.low} to ${r.high}${r.coverage ? ` (past ranges like this held ${r.coverage.pct}% of the time over ${r.coverage.windows} windows)` : ""}; not a forecast.`);
  }
  return { summary: `${i.name} closed at ${m.close} on ${m.date}: ${ch}.${pos} ${trend}`, points: points.slice(0, 6) };
}

export async function explainChart(ai: AIClient, i: ExplainInput, userId: number | null): Promise<AIResult<ExplainText>> {
  const f = explainFacts(i);
  return ai.generate<ExplainText>({ prompt: XCHART_EXPLAIN, vars: f, userId, fallback: () => deterministicExplain(i), check: (v) => checkGrounded({ summary: v.summary, points: v.points }, f) });
}
