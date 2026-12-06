// 4.1A.4.9: every AI prompt receives the grounding envelope, and answers are checked against it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkGrounded, forbiddenClaims, missingGrounding, statusUpgrade, unsupportedTopics, withGrounding, GROUNDING_SECTIONS } from "../lib/intelligence/validation/grounding.ts";
import { annotationFacts } from "../lib/intelligence/tradevision/annotate.ts";
import { investmentFacts } from "../lib/intelligence/fundamentals/explain.ts";
import type { InvestmentAnalysis } from "../lib/intelligence/fundamentals/analysis.ts";
import type { ChartSpec } from "../lib/intelligence/tradevision/spec.ts";

const env = { instrument: { id: "TCS", kind: "equity" as const }, dataFreshness: { freshness: "eod", asOf: "2026-12-04", source: "bhavcopy" }, provenance: { engines: ["typescript"], versions: {} }, limitations: [], riskConstraints: { notApplicable: "x" } };

test("grounding: envelope is complete and adds the common limitations", () => {
  const f = withGrounding({ price: 100 }, env);
  assert.deepEqual(missingGrounding(f), []);
  assert.ok(f.grounding.limitations.some((l) => /not probabilities of profit/.test(l)));
  assert.deepEqual(missingGrounding({ price: 1 }), [...GROUNDING_SECTIONS]);
});

test("grounding: investment and TradeVision facts carry the envelope", () => {
  const a = { symbol: "TCS", name: "TCS", status: "INSUFFICIENT DATA", asOf: "2026-12-04", price: null, latestPeriod: null, reportingDates: [], quality: null, multiples: null, historical: [], peers: null, dcf: null, marginOfSafety: null, reasonsToAvoid: [], missing: ["cash flow"] } as unknown as InvestmentAnalysis;
  assert.deepEqual(missingGrounding(investmentFacts(a)), []);
  const spec = { version: 1, instrument: "TCS", timeframe: "1D", window: { from: 1.7e9, to: 1.76e9, low: 3000, high: 4000 }, elements: [] } as unknown as ChartSpec;
  assert.deepEqual(missingGrounding(annotationFacts(spec)), []);
});

test("grounding: a non-actionable status cannot be turned into a call to act", () => {
  assert.equal(statusUpgrade("Strong buy here.", "NO TRADE").length, 1);
  assert.equal(statusUpgrade("Wait for the close above 120.", "NO TRADE").length, 0);
  assert.equal(statusUpgrade("Buy now.", "READY").length, 0); // only non-actionable statuses are guarded
});

test("grounding: margin, PoP and financials are rejected unless the facts contain them", () => {
  assert.deepEqual(unsupportedTopics("The margin required is high.", { premium: 10 }), ["margin requirement is not in the verified facts"]);
  assert.deepEqual(unsupportedTopics("The margin required is high.", { marginRequired: 1 }), []);
  assert.equal(unsupportedTopics("It has a 70% win rate.", {}).length, 1);
  assert.equal(unsupportedTopics("Revenue grew strongly.", { price: 1 }).length, 1);
  assert.equal(unsupportedTopics("Delta of 0.42 suggests ...", { price: 1 }).length, 1);
});

test("grounding: stating that a topic is absent or unavailable is a limitation, not an invented claim", () => {
  const none = { price: 1 };
  assert.deepEqual(unsupportedTopics("A setup score is not a probability of profit.", none), []);
  assert.deepEqual(unsupportedTopics("Setup score ranks candidates by the listed evidence. It is not a probability of profit: no calibrated probability model exists yet.", none), []);
  assert.deepEqual(unsupportedTopics("The margin requirement is unavailable.", none), []);
  assert.deepEqual(unsupportedTopics("The margin required is not provided by the broker.", none), []);
  assert.deepEqual(unsupportedTopics("No win rate is available for this setup.", none), []);
  // Assertions still fail, including in a sentence that also has a disclaimer, and across sentences.
  assert.equal(unsupportedTopics("There is no doubt the probability of profit is high.", none).length, 1);
  assert.equal(unsupportedTopics("This is not financial advice. The win rate is strong.", none).length, 1);
  assert.equal(unsupportedTopics("It is not a probability of profit, but the win rate is high.", none).length, 1);
  assert.equal(unsupportedTopics("The margin requirement is high and a win rate is not provided.", none).length, 1);
});

test("grounding: a fact key with only null or empty values does not support the topic", () => {
  const noFinancials = { price: 100, quality: null, latestPeriod: null, multiples: { pe: null, pb: null }, marginRequired: null, greeks: {} };
  assert.deepEqual(unsupportedTopics("Revenue grew strongly and EBITDA is healthy.", noFinancials), ["financial statements is not in the verified facts"]);
  assert.equal(unsupportedTopics("The margin required is high.", noFinancials).length, 1);
  assert.equal(unsupportedTopics("Delta of 0.42 suggests ...", noFinancials).length, 1);
  assert.deepEqual(unsupportedTopics("Revenue grew strongly.", { ...noFinancials, multiples: { pe: 24.1, pb: null } }), []);
  assert.deepEqual(unsupportedTopics("Delta of 0.42 suggests ...", { greeks: { delta: 0.42 } }), []);
  assert.equal(unsupportedTopics("The margin required is high.", { marginOfSafety: 0.2 }).length, 1);
  assert.deepEqual(unsupportedTopics("The margin required is high.", { requiredMargin: 120000 }), []);
  // Production-shaped facts for a stock with no reported financials.
  const a = { symbol: "TCS", name: "TCS", status: "INSUFFICIENT DATA", asOf: "2026-12-04", price: 3500, latestPeriod: null, reportingDates: [], quality: null, multiples: null, historical: [], peers: null, dcf: null, marginOfSafety: null, reasonsToAvoid: [], missing: ["income statement"] } as unknown as InvestmentAnalysis;
  const bad = checkGrounded({ thesis: "Revenue grew strongly and EBITDA is healthy." }, investmentFacts(a));
  assert.ok(bad.some((p) => /financial statements is not in the verified facts/.test(p)), bad.join("|"));
});

test("grounding: the risk-free rate is a pricing input, a risk-free trade is a forbidden claim", () => {
  assert.deepEqual(forbiddenClaims("Greeks and fair values come from Black-Scholes with a flat risk-free rate; real premiums include skew and liquidity effects."), []);
  assert.deepEqual(forbiddenClaims("Priced at a 6.5% risk free interest rate and the risk-free yield curve is flat."), []);
  assert.equal(forbiddenClaims("This spread is risk-free.").length, 1);
  assert.equal(forbiddenClaims("A risk free trade with the risk-free rate at 6.5%.").length, 1);
  // The platform's own disclaimers pass when repeated; claims still fail.
  for (const ok of ["Stop-loss execution is not guaranteed; prices can gap through stops.", "A stop is a planned exit, not a guaranteed fill.", "No strategy guarantees profits, and a good backtest does not guarantee future results.", "This position is not risk-free."]) assert.deepEqual(forbiddenClaims(ok), [], ok);
  assert.equal(forbiddenClaims("Profit is guaranteed.").length, 1);
  assert.equal(forbiddenClaims("You won't lose, it's guaranteed.").length, 1);
  assert.equal(forbiddenClaims("Stops are not guaranteed fills, but this target is guaranteed.").length, 1);
  assert.equal(forbiddenClaims("Not 70% probability of a move.").length, 1, "numeric probability claims are not excused by a negation");
});

test("grounding: advising against an action is not a status upgrade", () => {
  for (const ok of ["Do not buy now; wait for confirmation.", "Don't enter now, the setup is invalidated.", "Avoid buy now orders until volume confirms.", "Wait for a close above 105 rather than buy now."]) assert.deepEqual(statusUpgrade(ok, "NO TRADE"), [], ok);
  assert.equal(statusUpgrade("Strong buy here.", "NO TRADE").length, 1);
  assert.equal(statusUpgrade("Do not wait, buy now.", "WAIT").length, 1);
  assert.equal(statusUpgrade("Don't sell now; buy now instead.", "AVOID").length, 1);
  const f = withGrounding({ price: 100 }, env);
  assert.deepEqual(checkGrounded({ summary: "Do not buy now; wait for confirmation." }, f, "NO TRADE"), []);
});

test("grounding: checkGrounded combines number, status and topic checks", () => {
  const f = withGrounding({ price: 100, stop: 95 }, env);
  assert.deepEqual(checkGrounded({ summary: "Price 100, stop 95. No trade." }, f, "NO TRADE"), []);
  const bad = checkGrounded({ summary: "Price 100, target 187.5. Strong buy; win rate is high." }, f, "NO TRADE");
  assert.ok(bad.some((p) => /187\.5/.test(p)), bad.join("|"));
  assert.ok(bad.some((p) => /status upgraded/.test(p)));
  assert.ok(bad.some((p) => /probability of profit/.test(p)));
});
