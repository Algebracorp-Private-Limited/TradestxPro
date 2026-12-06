// 4.1A.4.10: the acceptance summary measures what ai_usage recorded; the spending cap refuses before overspending.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyRejection, inputTokenUpperBound, PROVIDER_OVERHEAD_TOKENS, SpendCap, summarize, verdict } from "../lib/intelligence/ai-providers/acceptance.ts";
import type { UsageRecord } from "../lib/intelligence/ai-providers/types.ts";

const rec = (o: Partial<UsageRecord>): UsageRecord => ({ at: "2026-11-30T10:00:00Z", userId: 1, provider: "anthropic", model: "claude-opus-5-5", promptId: "options.contract", promptVersion: "1", inputTokens: 1000, outputTokens: 500, costUsd: 0.014, latencyMs: 16000, outcome: "ok", ...o });

test("acceptance: the 2026-11-30 pattern (9 of 10 rejected after billing) is reported as failing", () => {
  const rows = [rec({}), ...Array.from({ length: 9 }, () => rec({ outcome: "invalid-output", costUsd: 0.047, error: "$.buyAssessment: longer than 600; $.risks: more than 6 items" }))];
  const s = summarize(rows);
  assert.equal(s.totals.attempts, 10);
  assert.equal(s.totals.rejected, 9);
  assert.equal(s.totals.acceptanceRate, 0.1);
  assert.equal(s.groups[0].rejections.schema, 9);
  assert.equal(s.totals.wastedUsd, 0.423);
  const v = verdict(s);
  assert.equal(v.pass, false);
  assert.ok(v.failures.some((f) => /acceptance 10\.0%/.test(f)));
});

test("acceptance: rejection classes separate schema from grounding", () => {
  assert.deepEqual(classifyRejection({ outcome: "invalid-output", error: "numbers not in the verified facts: 187.5" }), ["grounding:numbers"]);
  assert.deepEqual(classifyRejection({ outcome: "invalid-output", error: "status upgraded: x; unsupported claims: y" }).sort(), ["grounding:status", "grounding:topic"]);
  assert.deepEqual(classifyRejection({ outcome: "invalid-output", error: "Unexpected token } in JSON" }), ["unparseable"]);
  assert.deepEqual(classifyRejection({ outcome: "error", error: "timeout" }), ["provider-error"]);
  assert.deepEqual(classifyRejection({ outcome: "ok" }), []);
});

test("acceptance: fallback, cache, repaired and latency are counted per prompt version", () => {
  const rows = [
    ...Array.from({ length: 20 }, (_, i) => rec({ promptVersion: "2", latencyMs: 1000 * (i + 1), ...(i === 0 ? { error: "repaired: $.risks trimmed" } : {}) })),
    rec({ provider: "fallback", model: null, promptVersion: "2", outcome: "fallback", costUsd: 0, error: "all providers failed" }),
    rec({ provider: "cache", promptVersion: "2", outcome: "cache", costUsd: 0 }),
  ];
  const s = summarize(rows);
  assert.equal(s.groups.length, 1);
  assert.equal(s.groups[0].repaired, 1);
  assert.equal(s.groups[0].latencyMs.p50, 10000);
  assert.equal(s.groups[0].latencyMs.p95, 19000);
  assert.equal(s.fallback["options.contract@2"].count, 1);
  assert.equal(s.cache["options.contract@2"], 1);
  assert.deepEqual(verdict(s), { pass: true, failures: [] });
});

test("acceptance: the verdict judges the current prompt version alone (older successes cannot approve it)", () => {
  const rows = [
    ...Array.from({ length: 100 }, () => rec({ promptVersion: "1", at: "2026-11-29T10:00:00Z" })),
    rec({ promptVersion: "2", at: "2026-11-30T11:00:00Z", outcome: "invalid-output", error: "unsupported claims: margin" }),
    rec({ provider: "fallback", model: null, promptVersion: "2", at: "2026-11-30T11:00:01Z", outcome: "fallback", costUsd: 0, error: "all providers failed" }),
  ];
  const s = summarize(rows);
  assert.deepEqual(s.current, { "options.contract": "2" });
  assert.equal(s.totals.acceptanceRate, round2(100 / 101));
  const v = verdict(s);
  assert.equal(v.pass, false);
  assert.ok(v.failures.some((f) => /options\.contract@2: only 1 paid attempts/.test(f)));
  assert.ok(v.failures.some((f) => /options\.contract@2: acceptance 0\.0%/.test(f)));
  assert.ok(v.failures.some((f) => /options\.contract@2: fallback served 1 of 1/.test(f)));
  assert.equal(verdict(summarize([])).pass, false);
});
const round2 = (x: number) => Math.round(x * 1e4) / 1e4;

test("acceptance: cache hits are served requests in the fallback share", () => {
  const rows = [
    ...Array.from({ length: 20 }, () => rec({ promptVersion: "2" })),
    ...Array.from({ length: 100 }, () => rec({ provider: "cache", promptVersion: "2", outcome: "cache", costUsd: 0 })),
    ...Array.from({ length: 3 }, () => rec({ provider: "fallback", model: null, promptVersion: "2", outcome: "fallback", costUsd: 0, error: "all providers failed" })),
  ];
  assert.deepEqual(verdict(summarize(rows)), { pass: true, failures: [] }); // 3 of 123 = 2.4%
  const heavy = [...rows.slice(0, 20), ...Array.from({ length: 3 }, () => rows[120])];
  assert.ok(verdict(summarize(heavy)).failures.some((f) => /fallback served 3 of 23 requests/.test(f))); // 13% without cache
});

test("acceptance: the input-token bound counts every byte of the request, schema included", () => {
  const schema = { type: "object", properties: { summary: { type: "string" } } };
  const base = inputTokenUpperBound({ system: "abc", user: "de", schema });
  assert.equal(base, 5 + JSON.stringify(schema).length + PROVIDER_OVERHEAD_TOKENS);
  // Multi-byte text counts by bytes (₹ is 3 bytes in UTF-8), never by characters.
  assert.equal(inputTokenUpperBound({ system: "₹", user: "", schema: {} }), 3 + 2 + PROVIDER_OVERHEAD_TOKENS);
  assert.ok(inputTokenUpperBound({ system: "abc", user: "de", schema: { ...schema, extra: "x".repeat(100) } }) > base);
});

test("acceptance: the spending cap refuses a call whose worst case would cross it", () => {
  assert.throws(() => new SpendCap(0));
  const cap = new SpendCap(0.1);
  const w = SpendCap.worstCase({ m: { input: 4, output: 20 } }, "m", 2000, 1500)!; // 0.008 + 0.03
  assert.equal(w, 0.038);
  assert.equal(cap.reserve(w), true);
  cap.settle(w, 0.02);
  assert.equal(cap.reserve(w), true);
  cap.settle(w, null); // unknown actual is charged at the worst case
  assert.equal(cap.status.spentUsd, 0.058);
  assert.equal(cap.reserve(w), true); // 0.058 + 0.038 = 0.096 still fits under 0.1
  assert.equal(cap.reserve(0.005), false); // 0.096 + 0.005 would cross it: refused before any call
  assert.equal(cap.reserve(null), false); // unknown price: refused
});
