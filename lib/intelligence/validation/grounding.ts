/**
 * Numerical grounding: every number an AI explanation states must appear in the verified facts
 * (within a tolerance), so the model cannot invent prices, levels, ratios or probabilities.
 */

/** All finite numbers inside a facts object (recursively). */
export function factNumbers(facts: unknown, out: number[] = []): number[] {
  if (typeof facts === "number" && Number.isFinite(facts)) out.push(facts);
  else if (Array.isArray(facts)) facts.forEach((f) => factNumbers(f, out));
  else if (facts && typeof facts === "object") Object.values(facts).forEach((f) => factNumbers(f, out));
  else if (typeof facts === "string") for (const m of facts.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)) out.push(Number(m[0].replace(/,/g, "")));
  return out;
}

/** Numbers written in text: "1,234.5", "₹2.5 crore" (read as 2.5 or 25000000), "62%", "1.5R". */
export function textNumbers(text: string): { raw: string; values: number[] }[] {
  const out: { raw: string; values: number[] }[] = [];
  for (const m of text.matchAll(/(-?\d[\d,]*(?:\.\d+)?)\s*(crore|lakh|cr\b)?/gi)) {
    const v = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(v)) continue;
    const unit = m[2]?.toLowerCase();
    out.push({ raw: m[0].trim(), values: unit === "crore" || unit === "cr" ? [v, v * 1e7] : unit === "lakh" ? [v, v * 1e5] : [v] });
  }
  return out;
}

/** Small integers (counts, periods like 14/20/50/200, dates' parts) are allowed without a match. */
const trivial = (v: number) => Number.isInteger(v) && Math.abs(v) <= 252;

/**
 * Returns the numbers in `text` that match no fact within `relTol` (relative) or ±0.05 absolute,
 * also allowing a fact rounded to 0–2 decimals. Empty = grounded.
 */
export function ungroundedNumbers(text: string, facts: unknown, relTol = 0.005): string[] {
  const known = factNumbers(facts);
  const bad: string[] = [];
  const seen = new Set<string>();
  for (const { raw, values } of textNumbers(text)) {
    if ((values.length === 1 && trivial(values[0])) || seen.has(raw)) continue;
    seen.add(raw);
    const ok = values.some((value) => known.some((k) => Math.abs(k - value) <= Math.max(0.05, Math.abs(k) * relTol) || [0, 1, 2].some((d) => Math.abs(Number(k.toFixed(d)) - value) < 1e-9)));
    if (!ok) bad.push(raw);
  }
  return bad;
}

/** Phrases that present scores or setups as certainties/probabilities. "Risk-free rate" (a pricing input) is not a claim. */
const FORBIDDEN: { re: RegExp; negatable: boolean }[] = [
  { re: /\bguarantee[sd]?\b/gi, negatable: true },
  { re: /\brisk[- ]free\b(?![- ](interest[- ])?(rate|return|yield)s?\b)/gi, negatable: true },
  { re: /\bsure[- ]shot\b/gi, negatable: true },
  { re: /\bcertain(ly)? (to|profit)/gi, negatable: true },
  { re: /\b\d{1,3}\s*%\s*(probability|chance|likely)/gi, negatable: false },
  { re: /\bprobability of (profit|success) (is|of)\b/gi, negatable: false },
];
/**
 * A negation directly governing the phrase, at most two plain words before it with no punctuation in between:
 * "not guaranteed", "does not guarantee", "no strategy guarantees", "is not risk-free". Punctuation breaks the link, so
 * "you won't lose, it's guaranteed" is still a claim.
 */
const GOVERNING_NEGATION = /\b(not|no|never|cannot|can't|isn't|aren't|wasn't|don't|doesn't|won't|nothing)\s+([\w'-]+\s+){0,2}$/i;
export function forbiddenClaims(text: string): string[] {
  return FORBIDDEN.filter(({ re, negatable }) =>
    [...text.matchAll(re)].some((m) => !negatable || !GOVERNING_NEGATION.test(text.slice(Math.max(0, (m.index ?? 0) - 60), m.index))),
  ).map(({ re }) => re.source);
}

/** Combined check for an explanation object (all string fields). */
export function checkExplanation(value: unknown, facts: unknown): string[] {
  const texts: string[] = [];
  const walk = (x: unknown) => {
    if (typeof x === "string") texts.push(x);
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(value);
  const all = texts.join("\n");
  const problems: string[] = [];
  const u = ungroundedNumbers(all, facts);
  if (u.length) problems.push(`numbers not in the verified facts: ${u.slice(0, 8).join(", ")}`);
  const f = forbiddenClaims(all);
  if (f.length) problems.push(`forbidden certainty/probability claims: ${f.join(", ")}`);
  return problems;
}

// ---------------------------------------------------------------- grounding envelope (4.1A.4.9)
/**
 * What every AI explanation receives beside its computed values, so it can say how fresh, where from and how far
 * the numbers can be trusted. Deterministic code fills it before any model call; "not applicable" is stated, not
 * left out.
 */
export type GroundingEnvelope = {
  instrument: { id: string; name?: string | null; kind: "equity" | "index" | "option" | "future" | "strategy" | "chart"; sector?: string | null };
  dataFreshness: { freshness: string | null; asOf: string | null; source: string | null };
  provenance: { engines: string[]; versions: Record<string, string> };
  limitations: string[];
  riskConstraints: Record<string, number | string | null> | { notApplicable: string };
};
export const GROUNDING_SECTIONS = ["instrument", "dataFreshness", "provenance", "limitations", "riskConstraints"] as const;
export const COMMON_LIMITATIONS = [
  "Scores and setups rank evidence; they are not probabilities of profit.",
  "All figures describe past or current data; none is a forecast.",
];

export function withGrounding<T extends object>(facts: T, g: GroundingEnvelope): T & { grounding: GroundingEnvelope } {
  return { ...facts, grounding: { ...g, limitations: [...COMMON_LIMITATIONS, ...g.limitations] } };
}

/** Required envelope sections missing from a facts object (empty = complete). */
export function missingGrounding(facts: unknown): string[] {
  const g = (facts as { grounding?: Record<string, unknown> } | null)?.grounding;
  if (!g || typeof g !== "object") return [...GROUNDING_SECTIONS];
  return GROUNDING_SECTIONS.filter((k) => g[k] === undefined || g[k] === null);
}

/** Statuses that must not be presented as an instruction to trade. */
const NON_ACTIONABLE = /^(NO TRADE|AVOID|INSUFFICIENT DATA|INVALIDATED|WATCHLIST|WAIT|RESTRICTED)/i;
const ACTION_WORDS = /\b(buy now|sell now|enter now|strong buy|strong sell|must buy|must sell|go long now|go short now|load up|accumulate aggressively)\b/gi;
/** "Do not buy now", "avoid going long now", "wait instead of entering now" advise against acting; they are not upgrades. */
const ADVISES_AGAINST = /\b(avoid|instead of|rather than)\s+$/i;

/** The model may explain a non-actionable status but not turn it into a call to act. */
export function statusUpgrade(text: string, status: string | null | undefined): string[] {
  if (!status || !NON_ACTIONABLE.test(status)) return [];
  for (const m of text.matchAll(ACTION_WORDS)) {
    const before = text.slice(Math.max(0, (m.index ?? 0) - 60), m.index);
    if (GOVERNING_NEGATION.test(before) || ADVISES_AGAINST.test(before)) continue;
    return [`"${m[0]}" contradicts the computed status ${status}`];
  }
  return [];
}

/** Topics the model may only discuss when the facts contain them (otherwise it is inventing them). */
const TOPICS: { name: string; text: RegExp; facts: RegExp }[] = [
  { name: "margin requirement", text: /\bmargin (required|requirement|blocked|needed)\b|\bSPAN\b/i, facts: /^(?!marginOfSafety)margin|^requiredMargin$|^span/i },
  { name: "probability of profit", text: /\b(probability of profit|chance of profit|win rate|success rate|hit rate)\b/i, facts: /^(pop|probabilityOfProfit|winRate)$/i },
  { name: "financial statements", text: /\b(revenue|net profit|EBITDA|earnings per share|EPS|order book)\b/i, facts: /^(revenue|netProfit|ebitda|eps|quality|latestPeriod|multiples)$/i },
  { name: "historical returns", text: /\b(returned|has returned|gave a return of|CAGR)\b/i, facts: /^(ret|return|cagr|historical|stockReturnPct|slopePctPerYear)/i },
  { name: "Greeks", text: /\b(delta|gamma|theta|vega|vanna|volga|charm)\s+(of|is|was|at)\s+-?\d/i, facts: /^(delta|gamma|theta|vega|greeks|metrics)$/i },
];

/** True when a value carries data: a non-null primitive, or an array/object with at least one such value inside. */
function populated(v: unknown): boolean {
  if (v === null || v === undefined || v === "") return false;
  if (Array.isArray(v)) return v.some(populated);
  if (typeof v === "object") return Object.values(v).some(populated);
  return typeof v !== "number" || Number.isFinite(v);
}

/** Keys of the facts (at any depth) whose values carry data; a key present only with null or empty values is absent. */
function populatedKeys(facts: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(facts)) facts.forEach((x) => populatedKeys(x, out));
  else if (facts && typeof facts === "object") {
    for (const [k, v] of Object.entries(facts)) {
      if (populated(v)) out.add(k);
      populatedKeys(v, out);
    }
  }
  return out;
}
/** A negation shortly before the mention ("not a probability of profit", "no margin requirement is given"). */
const NEGATED_BEFORE = /\b(not|no|never|without|cannot|can't|isn't|aren't|wasn't|weren't|nor)\b(\W+[\w'-]+){0,5}\W*$/i;
/** Unavailability stated right after the mention ("the margin requirement is unavailable / not provided"). */
const UNAVAILABLE_AFTER = /^\W*([\w'-]+\W+){0,4}?(is|are|was|were|remains?)?\s*(not (available|provided|computed|calculated|modelled|modeled|known|supplied|included|estimated)|unavailable|unknown|missing)\b/i;
/** Phrases that contain a negation word but assert (e.g. "there is no doubt the probability of profit…"). */
const ASSERTIVE_NEGATION = /\bno (doubt|question)\b|\bnot only\b/i;

/** True when every mention of the topic in the sentence is a negation or a statement that it is unavailable. */
function onlyDisclaimed(sentence: string, topic: RegExp): boolean {
  const re = new RegExp(topic.source, topic.flags.includes("g") ? topic.flags : topic.flags + "g");
  let any = false;
  for (const m of sentence.matchAll(re)) {
    any = true;
    const before = sentence.slice(0, m.index);
    const after = sentence.slice((m.index ?? 0) + m[0].length);
    const negated = NEGATED_BEFORE.test(before) && !ASSERTIVE_NEGATION.test(before);
    if (!negated && !UNAVAILABLE_AFTER.test(after)) return false;
  }
  return any;
}

/**
 * Topics mentioned without support in the facts. A sentence that only says the topic is absent ("a setup score is not a
 * probability of profit", "the margin requirement is unavailable") is a limitation, not an invented figure, and passes;
 * any number in it is still checked against the facts by `ungroundedNumbers`.
 */
export function unsupportedTopics(text: string, facts: unknown): string[] {
  const keys = [...populatedKeys(facts)];
  const sentences = text.split(/(?<=[.!?;])\s+|\n+/);
  return TOPICS.filter((t) => !keys.some((k) => t.facts.test(k)) && sentences.some((s) => t.text.test(s) && !onlyDisclaimed(s, t.text))).map((t) => `${t.name} is not in the verified facts`);
}

/** Full grounding check for an AI answer: numbers, certainty claims, status upgrades and invented topics. */
export function checkGrounded(value: unknown, facts: unknown, status?: string | null): string[] {
  const texts: string[] = [];
  const walk = (x: unknown) => {
    if (typeof x === "string") texts.push(x);
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(value);
  const all = texts.join("\n");
  const problems = checkExplanation(value, facts);
  const up = statusUpgrade(all, status);
  if (up.length) problems.push(`status upgraded: ${up.join("; ")}`);
  const topics = unsupportedTopics(all, facts);
  if (topics.length) problems.push(`unsupported claims: ${topics.join("; ")}`);
  return problems;
}
