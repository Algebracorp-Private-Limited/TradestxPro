/**
 * XChart multi-AI microstructure analysis (Phase 4.1B B.49). Every configured provider independently reads the same
 * deterministic order-flow summary and answers with:
 *   - a reading of the aggressor balance (buy-side / sell-side / two-sided / insufficient) with the fact ids it rests on;
 *   - a short grounded summary and at most 4 observations, each citing fact ids.
 * It reuses the shared B.29 consensus engine: identical rendered prompt for every member (hashed), the same schema and
 * grounding checks, abstention instead of fallback, comparison without merging, and no confidence or probability field.
 *
 * Input: compact per-bar aggregates of a footprint the user built in the browser from their own file (B.36/B.47). The
 * server never trusts the client's derived numbers: it validates every bar (finite, ordered, volume = bid + ask + unknown,
 * prices inside the range) and recomputes delta, delta %, per-session CVD, causal delta z-scores and divergences itself.
 * Raw trades never leave the browser. The facts say the data is user-supplied and not verified against an exchange feed.
 *
 * The answers must not claim to identify participants (institutions, smart money, spoofing, icebergs, dealers): the data
 * has no participant identity, so such text makes the member abstain.
 */
import { compareCategorical, runIndependent, type ConsensusMember, type IndependentRun, type MemberOutcome } from "../ai-providers/consensus.ts";
import { facts, registerPrompt, SHARED_RULES } from "../ai-providers/prompts.ts";
import type { JsonSchema } from "../core/schema.ts";
import { checkGrounded, withGrounding } from "../validation/grounding.ts";

export const MICRO_FACTS_VERSION = "xmicro-facts-1";
export const MICRO_READINGS = ["buy-side", "sell-side", "two-sided", "insufficient"] as const;
export type MicroReading = (typeof MICRO_READINGS)[number];

export { MICRO_LIMITS, microstructurePayload, type MicroBarInput, type MicroInput } from "./payload.ts";
import { MICRO_LIMITS, type MicroBarInput, type MicroInput } from "./payload.ts";
const IST = 19_800;

const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const NUM_KEYS = ["t0", "t1", "open", "high", "low", "close", "bid", "ask", "unknown", "volume", "minDelta", "maxDelta", "poc", "stackedBuy", "stackedSell", "events"] as const;

/** Validates the untrusted body. Returns the cleaned input or the first problem found. */
export function validateMicroInput(body: unknown): { input: MicroInput } | { error: string } {
  const o = body as Partial<MicroInput> | null;
  if (!o || typeof o !== "object") return { error: "input must be an object" };
  const instrument = typeof o.instrument === "string" ? o.instrument.replace(/[^\w .:&-]/g, "").slice(0, 40).trim() : "";
  if (!instrument) return { error: "instrument is required" };
  if (o.basis !== "trades" && o.basis !== "snapshot-approximation" && o.basis !== "broker-ticks") return { error: "basis must be trades, snapshot-approximation or broker-ticks" };
  if (!num(o.timeframeS) || o.timeframeS <= 0 || o.timeframeS > 86_400) return { error: "timeframeS must be between 1 and 86400" };
  if (!num(o.rowSize) || o.rowSize <= 0) return { error: "rowSize must be positive" };
  const sideMethods: Record<string, number> = {};
  if (o.sideMethods && typeof o.sideMethods === "object") {
    for (const [k, v] of Object.entries(o.sideMethods).slice(0, 8)) if (num(v) && v >= 0) sideMethods[k.replace(/[^\w-]/g, "").slice(0, 24)] = v;
  }
  if (!Array.isArray(o.bars) || !o.bars.length) return { error: "bars must be a non-empty array" };
  if (o.bars.length > MICRO_LIMITS.maxBars) return { error: `at most ${MICRO_LIMITS.maxBars} bars` };
  const bars: MicroBarInput[] = [];
  for (const [i, raw] of o.bars.entries()) {
    const b = raw as Record<string, unknown>;
    if (!b || typeof b !== "object") return { error: `bar ${i}: not an object` };
    const bad = NUM_KEYS.find((k) => !num(b[k]));
    if (bad) return { error: `bar ${i}: ${bad} must be a finite number` };
    const x = Object.fromEntries(NUM_KEYS.map((k) => [k, b[k]])) as Omit<MicroBarInput, "final">;
    if (x.t1 <= x.t0) return { error: `bar ${i}: t1 must be after t0` };
    if (i && x.t0 < bars[i - 1].t1) return { error: `bar ${i}: bars must be in time order without overlap` };
    if (!(x.low > 0) || x.high < x.low || [x.open, x.close, x.poc].some((p) => p < x.low - 1e-9 || p > x.high + 1e-9)) return { error: `bar ${i}: prices are not inside the bar range` };
    if ([x.bid, x.ask, x.unknown, x.volume, x.stackedBuy, x.stackedSell, x.events].some((v) => v < 0)) return { error: `bar ${i}: volumes and counts must be non-negative` };
    if (Math.abs(x.bid + x.ask + x.unknown - x.volume) > Math.max(1e-6, x.volume * 1e-9)) return { error: `bar ${i}: volume must equal bid + ask + unknown` };
    const d = x.ask - x.bid;
    if (x.minDelta > Math.min(0, d) + 1e-9 || x.maxDelta < Math.max(0, d) - 1e-9) return { error: `bar ${i}: delta range does not contain the bar delta` };
    bars.push({ ...x, final: b.final === true });
  }
  return { input: { instrument, basis: o.basis, timeframeS: o.timeframeS, rowSize: o.rowSize, sideMethods, bars } };
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const pct = (a: number, b: number) => (b > 0 ? r2((100 * a) / b) : null);
const istDay = (t: number) => new Date((t + IST) * 1000).toISOString().slice(0, 10);
const istTime = (t: number) => new Date((t + IST) * 1000).toISOString().slice(11, 16);

export type MicroBarFact = { id: string; time: string; open: number; close: number; volume: number; delta: number; deltaPct: number | null; deltaZ: number | null; cvd: number; tags: string[] };
export type MicroSessionFact = { id: string; date: string; bars: number; open: number; close: number; high: number; low: number; volume: number; delta: number; deltaPct: number | null; cvdHigh: number; cvdLow: number };
export type MicroFacts = {
  instrument: string; basis: MicroInput["basis"]; approximate: boolean; timeframeS: number; rowSize: number;
  summary: {
    id: "summary"; finalBars: number; formingBarsExcluded: number; sessions: number; volume: number; knownSidePct: number | null;
    delta: number; deltaPct: number | null; priceChange: number; priceChangePct: number;
    barsBuyDominant: number; barsSellDominant: number; barsWithStackedBuy: number; barsWithStackedSell: number; divergentBars: number;
  };
  sessions: MicroSessionFact[];
  notableBars: MicroBarFact[];
  sideMethods: Record<string, number>;
  dataSource: string;
  version: typeof MICRO_FACTS_VERSION;
};

/**
 * Deterministic facts from validated bars. Only final bars are used (a forming bar can still change). CVD resets per IST
 * session; the delta z-score of bar i uses only the `zWindow` bars before it (causal). All numbers are rounded to 2 dp so
 * the model can quote them exactly.
 */
export function microstructureFacts(input: MicroInput): MicroFacts | { insufficient: string } {
  const bars = input.bars.filter((b) => b.final);
  if (bars.length < MICRO_LIMITS.minFinalBars) return { insufficient: `at least ${MICRO_LIMITS.minFinalBars} completed bars are needed (${bars.length} sent)` };
  const rows: (MicroBarFact & { day: string; raw: MicroBarInput })[] = [];
  const sessions = new Map<string, MicroSessionFact>();
  let cvd = 0, day = "";
  bars.forEach((b, i) => {
    const d = istDay(b.t0);
    if (d !== day) { day = d; cvd = 0; }
    const delta = b.ask - b.bid;
    cvd += delta;
    const prev = bars.slice(Math.max(0, i - MICRO_LIMITS.zWindow), i).map((x) => x.ask - x.bid);
    let z: number | null = null;
    if (prev.length >= MICRO_LIMITS.zWindow) {
      const m = prev.reduce((a, v) => a + v, 0) / prev.length;
      const sd = Math.sqrt(prev.reduce((a, v) => a + (v - m) ** 2, 0) / (prev.length - 1));
      z = sd > 0 ? r2((delta - m) / sd) : null;
    }
    const tags: string[] = [];
    if (z !== null && Math.abs(z) >= MICRO_LIMITS.zMin) tags.push(z > 0 ? "delta-z-high" : "delta-z-low");
    if (b.close > b.open && delta < 0) tags.push("up-bar-negative-delta");
    if (b.close < b.open && delta > 0) tags.push("down-bar-positive-delta");
    if (b.stackedBuy > 0) tags.push("stacked-buy");
    if (b.stackedSell > 0) tags.push("stacked-sell");
    rows.push({ id: `bar-${i + 1}`, time: `${d} ${istTime(b.t0)} IST`, open: b.open, close: b.close, volume: r2(b.volume), delta: r2(delta), deltaPct: pct(delta, b.bid + b.ask), deltaZ: z, cvd: r2(cvd), tags, day: d, raw: b });
    const s = sessions.get(d);
    if (!s) sessions.set(d, { id: `session-${d}`, date: d, bars: 1, open: b.open, close: b.close, high: b.high, low: b.low, volume: b.volume, delta, deltaPct: null, cvdHigh: cvd, cvdLow: cvd });
    else Object.assign(s, { bars: s.bars + 1, close: b.close, high: Math.max(s.high, b.high), low: Math.min(s.low, b.low), volume: s.volume + b.volume, delta: s.delta + delta, cvdHigh: Math.max(s.cvdHigh, cvd), cvdLow: Math.min(s.cvdLow, cvd) });
  });
  const sess = [...sessions.values()].map((s) => {
    const known = rows.filter((r) => r.day === s.date).reduce((a, r) => a + r.raw.bid + r.raw.ask, 0);
    return { ...s, volume: r2(s.volume), delta: r2(s.delta), deltaPct: pct(s.delta, known), cvdHigh: r2(s.cvdHigh), cvdLow: r2(s.cvdLow) };
  });
  const sum = (f: (b: MicroBarInput) => number) => bars.reduce((a, b) => a + f(b), 0);
  const vol = sum((b) => b.volume), known = sum((b) => b.bid + b.ask), delta = sum((b) => b.ask - b.bid);
  // Notable bars: the largest |z| first, then divergences and stacked imbalances, then the last 3 bars for context.
  const score = (r: MicroBarFact) => (r.tags.some((t) => t.startsWith("delta-z")) ? 100 + Math.abs(r.deltaZ ?? 0) : 0) + (r.tags.some((t) => t.includes("-delta")) ? 10 : 0) + (r.tags.some((t) => t.startsWith("stacked")) ? 5 : 0);
  const picked = new Set(rows.filter((r) => r.tags.length).sort((a, b) => score(b) - score(a)).slice(0, MICRO_LIMITS.maxNotable - 3).map((r) => r.id));
  rows.slice(-3).forEach((r) => picked.add(r.id));
  const notableBars: MicroBarFact[] = rows.filter((r) => picked.has(r.id)).map((r) => ({ id: r.id, time: r.time, open: r.open, close: r.close, volume: r.volume, delta: r.delta, deltaPct: r.deltaPct, deltaZ: r.deltaZ, cvd: r.cvd, tags: r.tags }));
  const first = bars[0], last = bars[bars.length - 1];
  return {
    instrument: input.instrument, basis: input.basis, approximate: input.basis !== "trades", timeframeS: input.timeframeS, rowSize: input.rowSize,
    summary: {
      id: "summary", finalBars: bars.length, formingBarsExcluded: input.bars.length - bars.length, sessions: sess.length, volume: r2(vol), knownSidePct: pct(known, vol),
      delta: r2(delta), deltaPct: pct(delta, known), priceChange: r2(last.close - first.open), priceChangePct: r2((100 * (last.close - first.open)) / first.open),
      barsBuyDominant: bars.filter((b) => b.ask > b.bid).length, barsSellDominant: bars.filter((b) => b.bid > b.ask).length,
      barsWithStackedBuy: bars.filter((b) => b.stackedBuy > 0).length, barsWithStackedSell: bars.filter((b) => b.stackedSell > 0).length,
      divergentBars: rows.filter((r) => r.tags.some((t) => t.includes("-delta"))).length,
    },
    sessions: sess, notableBars, sideMethods: input.sideMethods,
    dataSource: "user-supplied file, aggregated in the user's browser; not verified by TradestXPro against an exchange feed",
    version: MICRO_FACTS_VERSION,
  };
}

/**
 * Deterministic rule reading, shown beside the AI readings and never counted among them: summary delta % ≥ +10 is
 * buy-side, ≤ −10 sell-side, otherwise two-sided; insufficient when under half the volume has a known side.
 */
export function ruleReading(f: MicroFacts): { reading: MicroReading; rule: string } {
  const rule = "delta % of known-side volume: ≥ +10 buy-side, ≤ −10 sell-side, otherwise two-sided; insufficient below 50% known side";
  const s = f.summary;
  if (s.knownSidePct === null || s.knownSidePct < 50 || s.deltaPct === null) return { reading: "insufficient", rule };
  return { reading: s.deltaPct >= 10 ? "buy-side" : s.deltaPct <= -10 ? "sell-side" : "two-sided", rule };
}

export type MicroAnswer = { reading: MicroReading; summary: string; evidence: string[]; observations: { text: string; evidence: string[] }[] };

/** Answer schema shared by the footprint and order-book readings: no confidence or probability field. */
export function answerSchema(readings: readonly string[]): JsonSchema {
  return {
    type: "object", additionalProperties: false, required: ["reading", "summary", "evidence", "observations"],
    properties: {
      reading: { type: "string", enum: [...readings] },
      summary: { type: "string", maxLength: 600 },
      evidence: { type: "array", minItems: 1, maxItems: 8, items: { type: "string", maxLength: 60 } },
      observations: {
        type: "array", maxItems: 4,
        items: { type: "object", additionalProperties: false, required: ["text", "evidence"], properties: { text: { type: "string", maxLength: 240 }, evidence: { type: "array", minItems: 1, maxItems: 4, items: { type: "string", maxLength: 60 } } } },
      },
    },
  };
}
const SCHEMA = answerSchema(MICRO_READINGS);

export const XCHART_MICROSTRUCTURE = registerPrompt({
  id: "xchart.microstructure",
  version: "1",
  system: `${SHARED_RULES}
Task: you are one of several independent analysts reading the same order-flow summary. Every number was computed by TradestXPro from per-bar aggregates of a file the user loaded; the data is user-supplied and was not verified against an exchange feed. Do not try to guess what the other analysts will say.
- reading: the balance of aggressor volume in the facts: "buy-side" (buy-initiated volume clearly dominated), "sell-side", "two-sided" (no clear dominance or conflicting sessions), or "insufficient" when the facts do not support a reading (for example little known-side volume). It describes past order flow; it is not a forecast and carries no probability or confidence.
- evidence: the fact ids your reading rests on ("summary", "session-YYYY-MM-DD", "bar-N").
- summary: two or three sentences using only numbers from the facts. If approximate is true, say the sides were inferred from quote snapshots.
- observations: at most 4 short points, each citing fact ids.
- Delta is buy-initiated minus sell-initiated volume. Aggressor side does not identify who traded. Never claim to identify institutions, smart money, whales, dealers, spoofing, icebergs or manipulation: the data has no participant identity.
Never output code, markup or instructions.`,
  render: (v) => facts(v),
  schema: SCHEMA,
  maxTokens: 900,
});

export function microFactsForPrompt(f: MicroFacts) {
  return withGrounding({ ...f }, {
    instrument: { id: f.instrument, kind: "chart" },
    dataFreshness: { freshness: f.basis === "broker-ticks" ? "recorded-feed" : "user-file", asOf: f.sessions.at(-1)?.date ?? null, source: f.basis === "trades" ? "user trades file" : f.basis === "broker-ticks" ? "owner's broker live feed, recorded (updates, not every trade)" : "user quote-snapshot recording (approximate sides)" },
    provenance: { engines: ["xchart.footprint", "xchart.microstructure.facts"], versions: { facts: MICRO_FACTS_VERSION, prompt: XCHART_MICROSTRUCTURE.version } },
    limitations: [
      "Aggressor side is from the file's side column or the tick rule; it does not identify participants.",
      ...(f.basis === "trades" ? [] : f.basis === "broker-ticks"
        ? ["Approximate: built from broker feed updates, not every trade; volume between updates is unknown side."]
        : ["Approximate: each snapshot interval's volume was placed on one side; this is not a true footprint."]),
      "Independent readings can disagree; disagreement is reported, not resolved.",
    ],
    riskConstraints: { notApplicable: "an order-flow reading sizes no position" },
  });
}

/** Claims about who traded, which aggressor-side data cannot support. A negation right before the term is allowed. */
const PARTICIPANT_TERMS = /\b(institution(al)?s?|smart money|whales?|big players?|operators?|insiders?|dealers? (position|positioning|hedg\w*)|market makers? (are|were|is) (buying|selling|accumulating|distributing)|spoof\w*|iceberg\w*|manipulat\w*|FIIs?|DIIs?)\b/gi;
const NEGATION_BEFORE = /\b(not|no|never|cannot|can't|without|nor|doesn't|does not)\b(\W+[\w'-]+){0,6}\W*$/i;
export function participantClaims(text: string): string[] {
  return [...text.matchAll(PARTICIPANT_TERMS)].filter((m) => !NEGATION_BEFORE.test(text.slice(Math.max(0, (m.index ?? 0) - 80), m.index))).map((m) => m[0]);
}

export function factIds(f: MicroFacts): Set<string> {
  return new Set(["summary", ...f.sessions.map((s) => s.id), ...f.notableBars.map((b) => b.id)]);
}

/** Semantic checks on one answer: cited ids exist, text is grounded, no participant identification. */
export function microProblems(v: MicroAnswer, f: MicroFacts, grounded: unknown): string[] {
  const ids = factIds(f);
  const cited = [...v.evidence, ...v.observations.flatMap((o) => o.evidence)];
  const unknown = [...new Set(cited.filter((id) => !ids.has(id)))];
  const problems = unknown.length ? [`evidence cites unknown fact id(s): ${unknown.join(", ")}`] : [];
  const claims = participantClaims([v.summary, ...v.observations.map((o) => o.text)].join("\n"));
  if (claims.length) problems.push(`claims participant identity the data cannot show: ${[...new Set(claims)].join(", ")}`);
  return [...problems, ...checkGrounded({ summary: v.summary, observations: v.observations.map((o) => o.text) }, grounded)];
}

export type MicroMemberView = Omit<MemberOutcome<MicroAnswer>, "value"> & { reading: MicroReading | null; summary: string | null; evidence: string[]; observations: MicroAnswer["observations"] };
export type MicroConsensus = {
  promptId: string; promptVersion: string; snapshotHash: string;
  members: MicroMemberView[];
  reading: ReturnType<typeof compareCategorical<MicroAnswer>>;
  rule: ReturnType<typeof ruleReading>;
  facts: MicroFacts;
};

export function summarizeMicro(run: IndependentRun<MicroAnswer>, f: MicroFacts): MicroConsensus {
  const members = run.members.map((m): MicroMemberView => {
    const { value, ...rest } = m;
    return value ? { ...rest, reading: value.reading, summary: value.summary, evidence: value.evidence, observations: value.observations } : { ...rest, reading: null, summary: null, evidence: [], observations: [] };
  });
  return { promptId: run.promptId, promptVersion: run.promptVersion, snapshotHash: run.snapshotHash, members, reading: compareCategorical(run.members, (v) => v.reading), rule: ruleReading(f), facts: f };
}

export async function microstructureConsensus(members: readonly ConsensusMember[], f: MicroFacts, userId: number | null, fresh = false): Promise<MicroConsensus> {
  const g = microFactsForPrompt(f);
  const run = await runIndependent<MicroAnswer>(members, { prompt: XCHART_MICROSTRUCTURE, vars: g, userId, fresh, check: (v) => microProblems(v, f, g) });
  return summarizeMicro(run, f);
}
