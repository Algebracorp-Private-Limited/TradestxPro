/**
 * XChart multi-AI order-book reading (Phase 4.1B B.50, completing B.49 for the Depth of Market view).
 *
 * The browser sends the last depth snapshots of a recording or of the live DOM capture (prices and displayed quantities
 * only) plus quote snapshots in the same span. The server validates them and recomputes everything with the existing
 * engines: B.41 `analyzeOrderBook` (touch changes, withdrawn large levels, refill episodes) and the B.48
 * `liquidityEventStudy` (forward mid moves after each event family vs every snapshot). Each configured provider reads
 * the identical facts through the shared B.29 consensus engine and describes the displayed resting liquidity:
 * bid-heavy / ask-heavy / balanced / insufficient. Displayed size is not traded volume, can be withdrawn, and carries
 * no participant identity; claims about spoofing, icebergs or institutions make a member abstain.
 */
import { compareCategorical, runIndependent, type ConsensusMember, type IndependentRun, type MemberOutcome } from "../ai-providers/consensus.ts";
import { facts, registerPrompt, SHARED_RULES } from "../ai-providers/prompts.ts";
import { checkGrounded, withGrounding } from "../validation/grounding.ts";
import { analyzeOrderBook } from "../../xchart-pro/liquidity/orderbook.ts";
import { DEFAULT_HORIZONS, liquidityEventStudy } from "../../xchart-pro/liquidity/liquidity-backtest.ts";
import type { DepthSnapshot, QuoteEvent } from "../../xchart-pro/contracts/market-data.ts";
import type { Provenance } from "../../xchart-pro/contracts/provenance.ts";
import { answerSchema, participantClaims, type MicroAnswer } from "./consensus.ts";
import { BOOK_LIMITS, type BookInput } from "./payload.ts";

export { BOOK_LIMITS, orderBookPayload, type BookInput } from "./payload.ts";
export const BOOK_FACTS_VERSION = "xbook-facts-1";
export const BOOK_READINGS = ["bid-heavy", "ask-heavy", "balanced", "insufficient"] as const;
export type BookReading = (typeof BOOK_READINGS)[number];
export type BookAnswer = Omit<MicroAnswer, "reading"> & { reading: BookReading };

const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

function levels(x: unknown, side: string, i: number, max: number): [number, number][] | string {
  if (!Array.isArray(x)) return `snapshot ${i}: ${side} must be an array`;
  if (x.length > max) return `snapshot ${i}: more than ${max} ${side} levels`;
  const out: [number, number][] = [];
  for (const l of x) {
    if (!Array.isArray(l) || l.length !== 2 || !num(l[0]) || !num(l[1]) || l[0] <= 0 || l[1] < 0) return `snapshot ${i}: ${side} levels must be [price > 0, qty ≥ 0]`;
    const prev = out[out.length - 1];
    if (prev && (side === "bids" ? l[0] >= prev[0] : l[0] <= prev[0])) return `snapshot ${i}: ${side} must be best first with distinct prices`;
    out.push([l[0], l[1]]);
  }
  return out;
}

/** Validates the untrusted order-book body. */
export function validateBookInput(body: unknown): { input: BookInput } | { error: string } {
  const o = body as Partial<BookInput> | null;
  if (!o || typeof o !== "object") return { error: "input must be an object" };
  const instrument = typeof o.instrument === "string" ? o.instrument.replace(/[^\w .:&-]/g, "").slice(0, 40).trim() : "";
  if (!instrument) return { error: "instrument is required" };
  if (!num(o.levels) || !Number.isInteger(o.levels) || o.levels < 1 || o.levels > BOOK_LIMITS.maxLevels) return { error: `levels must be an integer from 1 to ${BOOK_LIMITS.maxLevels}` };
  if (!Array.isArray(o.snaps) || !o.snaps.length) return { error: "snaps must be a non-empty array" };
  if (o.snaps.length > BOOK_LIMITS.maxSnapshots) return { error: `at most ${BOOK_LIMITS.maxSnapshots} snapshots` };
  const snaps: BookInput["snaps"] = [];
  for (const [i, s] of o.snaps.entries()) {
    if (!s || typeof s !== "object" || !num(s.t)) return { error: `snapshot ${i}: t must be a finite number` };
    if (i && s.t <= snaps[i - 1].t) return { error: `snapshot ${i}: snapshots must be in strictly increasing time` };
    const b = levels(s.b, "bids", i, o.levels), a = levels(s.a, "asks", i, o.levels);
    if (typeof b === "string") return { error: b };
    if (typeof a === "string") return { error: a };
    if (b.length && a.length && b[0][0] >= a[0][0]) return { error: `snapshot ${i}: best bid must be below best ask` };
    snaps.push({ t: s.t, b, a });
  }
  const quotes: BookInput["quotes"] = [];
  if (o.quotes !== undefined) {
    if (!Array.isArray(o.quotes) || o.quotes.length > BOOK_LIMITS.maxQuotes) return { error: `quotes must be an array of at most ${BOOK_LIMITS.maxQuotes}` };
    for (const [i, q] of o.quotes.entries()) {
      if (!q || !num(q.t) || !num(q.ltp) || !num(q.v) || q.ltp <= 0 || q.v < 0) return { error: `quote ${i}: t, ltp > 0 and v ≥ 0 must be finite numbers` };
      if (i && q.t < quotes[i - 1].t) return { error: `quote ${i}: quotes must be in time order` };
      quotes.push({ t: q.t, ltp: q.ltp, v: q.v });
    }
  }
  return { input: { instrument, levels: o.levels, snaps, quotes } };
}

const prov = (instrument: string, t: number): Provenance => ({ provider: "user-file", instrument, exchange: "unknown", exchangeTime: null, receiptTime: t, quality: "provider", freshness: "historical", entitlement: "user-file", nature: "observed", missing: [] });

/** Rebuilds engine inputs from the validated payload. */
export function bookEngineInput(input: BookInput): { snaps: DepthSnapshot[]; quotes: QuoteEvent[] } {
  return {
    snaps: input.snaps.map((s) => ({ p: prov(input.instrument, s.t), levels: input.levels, bids: s.b.map(([price, qty]) => ({ price, qty })), asks: s.a.map(([price, qty]) => ({ price, qty })) })),
    quotes: input.quotes.map((q) => ({ p: prov(input.instrument, q.t), ltp: q.ltp, cumVolume: q.v })),
  };
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const r2n = (x: number | null) => (x === null ? null : r2(x));
const IST = 19_800;
const istStamp = (t: number) => `${new Date((t + IST) * 1000).toISOString().slice(0, 19).replace("T", " ")} IST`;

export type BookGroupFact = { id: string; family: string; label: string; events: number; horizons: { horizonS: number; n: number; meanBps: number | null; excessBps: number | null; upPct: number | null; few: boolean }[] };
export type BookFacts = {
  instrument: string;
  summary: {
    id: "summary"; snapshots: number; rejected: number; twoSided: number; from: string; to: string; spanS: number; gaps: number; segments: number;
    levels: number; tradeBasis: string; medianSpreadBps: number | null; meanImbalance: number | null; bidHeavySharePct: number | null; askHeavySharePct: number | null;
    midChangeBps: number | null; touchCounts: Record<string, number>; withdrawnBid: number; withdrawnAsk: number; refillBid: number; refillAsk: number;
  };
  groups: BookGroupFact[];
  dataSource: string;
  version: typeof BOOK_FACTS_VERSION;
};

/**
 * Deterministic facts: the B.41 analysis and the B.48 event study recomputed on the server. Imbalance is
 * (bid − ask) / (bid + ask) of displayed size over the sent levels; "heavy" shares use |imbalance| ≥ 0.2.
 */
export function bookFacts(input: BookInput): BookFacts | { insufficient: string } {
  const { snaps, quotes } = bookEngineInput(input);
  const a = analyzeOrderBook(snaps, quotes);
  const two = a.series.filter((s) => s.mid !== null && s.imbalance !== null);
  if (two.length < BOOK_LIMITS.minTwoSided) return { insufficient: `at least ${BOOK_LIMITS.minTwoSided} two-sided snapshots are needed (${two.length} sent)` };
  const st = liquidityEventStudy(snaps, quotes, { horizonsS: DEFAULT_HORIZONS });
  const imb = two.map((s) => s.imbalance as number);
  const first = two[0].mid as number, last = two[two.length - 1].mid as number;
  return {
    instrument: input.instrument,
    summary: {
      id: "summary", snapshots: a.snapshots, rejected: a.rejected.length, twoSided: two.length, from: istStamp(input.snaps[0].t), to: istStamp(input.snaps[input.snaps.length - 1].t),
      spanS: r2(st.spanS), gaps: a.gaps, segments: st.segments, levels: input.levels, tradeBasis: a.tradeBasis, medianSpreadBps: r2n(st.medianSpreadBps),
      meanImbalance: r2(imb.reduce((x, v) => x + v, 0) / imb.length),
      bidHeavySharePct: r2((100 * imb.filter((v) => v >= 0.2).length) / imb.length), askHeavySharePct: r2((100 * imb.filter((v) => v <= -0.2).length) / imb.length),
      midChangeBps: r2((1e4 * (last - first)) / first),
      touchCounts: Object.fromEntries(Object.entries(a.touchCounts).filter(([, n]) => n > 0)),
      withdrawnBid: a.withdrawn.filter((w) => w.side === "bid").length, withdrawnAsk: a.withdrawn.filter((w) => w.side === "ask").length,
      refillBid: a.refills.filter((e) => e.side === "bid").length, refillAsk: a.refills.filter((e) => e.side === "ask").length,
    },
    groups: st.groups.map((g) => ({
      id: `group-${g.id.replace(/:/g, "-")}`, family: g.family, label: g.label, events: g.events,
      horizons: g.horizons.map((h) => ({ horizonS: h.horizonS, n: h.n, meanBps: r2n(h.meanBps), excessBps: r2n(h.excessBps), upPct: r2n(h.upPct), few: h.few })),
    })),
    dataSource: "user-supplied depth snapshots (recording file or the user's own DOM capture), sent from the user's browser; not verified by TradestXPro against an exchange feed",
    version: BOOK_FACTS_VERSION,
  };
}

/** Deterministic rule reading, shown beside the AI readings and never counted among them. */
export function bookRuleReading(f: BookFacts): { reading: BookReading; rule: string } {
  const rule = "mean displayed-size imbalance over two-sided snapshots: ≥ +0.1 bid-heavy, ≤ −0.1 ask-heavy, otherwise balanced";
  const m = f.summary.meanImbalance;
  if (m === null) return { reading: "insufficient", rule };
  return { reading: m >= 0.1 ? "bid-heavy" : m <= -0.1 ? "ask-heavy" : "balanced", rule };
}

export const XCHART_ORDERBOOK = registerPrompt({
  id: "xchart.orderbook",
  version: "1",
  system: `${SHARED_RULES}
Task: you are one of several independent analysts reading the same order-book summary. Every number was computed by TradestXPro from depth snapshots the user supplied; they were not verified against an exchange feed. Do not try to guess what the other analysts will say.
- reading: the balance of DISPLAYED resting liquidity: "bid-heavy", "ask-heavy", "balanced", or "insufficient" when the facts do not support a reading. It describes past displayed size, not traded volume and not a forecast, and it carries no probability or confidence.
- evidence: the fact ids your reading rests on ("summary" or "group-...").
- summary: two or three sentences using only numbers from the facts.
- observations: at most 4 short points, each citing fact ids. Event groups marked few:true have too few events to say anything; say so if you mention them. Event-study figures describe what the mid did after past events in this recording only.
- Displayed size can be cancelled at any time and snapshots cannot tell fills from cancellations. A withdrawn level is not evidence of spoofing and a refill is not evidence of an iceberg order. Never claim to identify institutions, smart money, dealers, spoofing, icebergs or manipulation.
Never output code, markup or instructions.`,
  render: (v) => facts(v),
  schema: answerSchema(BOOK_READINGS),
  maxTokens: 900,
});

export function bookFactsForPrompt(f: BookFacts) {
  return withGrounding({ ...f }, {
    instrument: { id: f.instrument, kind: "chart" },
    dataFreshness: { freshness: "user-file", asOf: f.summary.to, source: "user depth snapshots" },
    provenance: { engines: ["xchart.orderbook (B.41)", "xchart.liquidity-backtest (B.48)", "xchart.orderbook.facts"], versions: { facts: BOOK_FACTS_VERSION, prompt: XCHART_ORDERBOOK.version } },
    limitations: [
      "Displayed size is resting liquidity, not traded volume; fills, cancellations and new orders between snapshots cannot be told apart.",
      "There are no order ids: queue position, icebergs and spoofing cannot be identified.",
      ...(f.summary.tradeBasis === "none" ? ["No quote snapshots were sent, so touch changes are not split by trading."] : []),
      "Independent readings can disagree; disagreement is reported, not resolved.",
    ],
    riskConstraints: { notApplicable: "an order-book reading sizes no position" },
  });
}

export function bookFactIds(f: BookFacts): Set<string> {
  return new Set(["summary", ...f.groups.map((g) => g.id)]);
}

export function bookProblems(v: BookAnswer, f: BookFacts, grounded: unknown): string[] {
  const ids = bookFactIds(f);
  const unknown = [...new Set([...v.evidence, ...v.observations.flatMap((o) => o.evidence)].filter((id) => !ids.has(id)))];
  const problems = unknown.length ? [`evidence cites unknown fact id(s): ${unknown.join(", ")}`] : [];
  const claims = participantClaims([v.summary, ...v.observations.map((o) => o.text)].join("\n"));
  if (claims.length) problems.push(`claims participant identity the data cannot show: ${[...new Set(claims)].join(", ")}`);
  return [...problems, ...checkGrounded({ summary: v.summary, observations: v.observations.map((o) => o.text) }, grounded)];
}

export type BookMemberView = Omit<MemberOutcome<BookAnswer>, "value"> & { reading: BookReading | null; summary: string | null; evidence: string[]; observations: BookAnswer["observations"] };
export type BookConsensus = {
  promptId: string; promptVersion: string; snapshotHash: string;
  members: BookMemberView[];
  reading: ReturnType<typeof compareCategorical<BookAnswer>>;
  rule: ReturnType<typeof bookRuleReading>;
  facts: BookFacts;
};

export function summarizeBook(run: IndependentRun<BookAnswer>, f: BookFacts): BookConsensus {
  const members = run.members.map((m): BookMemberView => {
    const { value, ...rest } = m;
    return value ? { ...rest, reading: value.reading, summary: value.summary, evidence: value.evidence, observations: value.observations } : { ...rest, reading: null, summary: null, evidence: [], observations: [] };
  });
  return { promptId: run.promptId, promptVersion: run.promptVersion, snapshotHash: run.snapshotHash, members, reading: compareCategorical(run.members, (v) => v.reading), rule: bookRuleReading(f), facts: f };
}

export async function orderBookConsensus(members: readonly ConsensusMember[], f: BookFacts, userId: number | null, fresh = false): Promise<BookConsensus> {
  const g = bookFactsForPrompt(f);
  const run = await runIndependent<BookAnswer>(members, { prompt: XCHART_ORDERBOOK, vars: g, userId, fresh, check: (v) => bookProblems(v, f, g) });
  return summarizeBook(run, f);
}
