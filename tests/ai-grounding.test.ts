// 4.1A.4.9: every AI prompt receives the grounding envelope, and answers are checked against it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkGrounded, missingGrounding, statusUpgrade, unsupportedTopics, withGrounding, GROUNDING_SECTIONS } from "../lib/intelligence/validation/grounding.ts";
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

test("grounding: checkGrounded combines number, status and topic checks", () => {
  const f = withGrounding({ price: 100, stop: 95 }, env);
  assert.deepEqual(checkGrounded({ summary: "Price 100, stop 95. No trade." }, f, "NO TRADE"), []);
  const bad = checkGrounded({ summary: "Price 100, target 187.5. Strong buy; win rate is high." }, f, "NO TRADE");
  assert.ok(bad.some((p) => /187\.5/.test(p)), bad.join("|"));
  assert.ok(bad.some((p) => /status upgraded/.test(p)));
  assert.ok(bad.some((p) => /probability of profit/.test(p)));
});
