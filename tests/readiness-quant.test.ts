import { test } from "node:test";
import assert from "node:assert/strict";
import { engineChecks, validationChecks } from "../lib/readiness-quant.ts";

const env = { QUANT_ENGINE_URL: "https://qe.example.test", QUANT_ENGINE_TOKEN: "tok", QUANT_ENGINE_MODE: "shadow" };
function fetchWith(answer: (url: string, auth: string | undefined) => { status: number; json: unknown } | Error) {
  return (async (url: string, init: RequestInit) => {
    const r = answer(url, (init.headers as Record<string, string>).Authorization);
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.json), { status: r.status });
  }) as unknown as typeof fetch;
}

test("validation checks read the committed CI summaries", () => {
  const [ind, der] = validationChecks();
  assert.equal(ind.status, "operational");
  assert.match(ind.detail, /202 of 202 indicators match/);
  assert.equal(der.status, "operational");
  const bad = validationChecks({ datasets: ["a"], indicators: { x: { status: "mismatch" } } }, { cases: 1, allPass: false, firstOrder: { p: { pass: false } }, secondOrder: {}, impliedVol: {}, typescript: {}, garch: [], smile: { pass: true } });
  assert.deepEqual(bad.map((c) => c.status), ["degraded", "degraded"]);
});

test("engine not configured: one not-configured check, no network", async () => {
  let called = false;
  const c = await engineChecks({}, (async () => { called = true; return new Response("{}"); }) as unknown as typeof fetch);
  assert.equal(c.length, 1);
  assert.equal(c[0].status, "not-configured");
  assert.equal(called, false);
});

test("engine configured: live readiness probe and the unauthenticated request must be refused", async () => {
  const ready = { status: "ready", engine: "python-numpy", engineVersion: "0.2.0", libraries: {}, indicators: 121, limits: {} };
  const good = await engineChecks(env, fetchWith((url, auth) => (url.endsWith("/v1/indicators") && auth === "Bearer " ? { status: 401, json: { error: { code: "unauthorized", message: "no" } } } : { status: 200, json: ready })));
  assert.deepEqual(good.map((c) => [c.id, c.status]), [["quant-engine", "operational"], ["quant-engine-auth", "operational"]]);
  assert.match(good[0].detail, /121 indicators; round trip \d+ ms\. Router mode: shadow/);
  const open = await engineChecks(env, fetchWith(() => ({ status: 200, json: ready })));
  assert.equal(open.find((c) => c.id === "quant-engine-auth")?.status, "blocked", "an engine that answers without a token is a blocker");
  const down = await engineChecks(env, fetchWith(() => new TypeError("connect ECONNREFUSED")));
  assert.equal(down[0].status, "unavailable");
  const wrongToken = await engineChecks(env, fetchWith(() => ({ status: 401, json: { error: { code: "unauthorized", message: "bad token" } } })));
  assert.match(wrongToken[0].action ?? "", /does not match/);
});

test("routing check: reports mode, approvals and the cache hit rate; flags primary with nothing approved", async () => {
  const { routingCheck } = await import("../lib/readiness-quant.ts");
  const stats = { entries: 3, hits: 6, misses: 2, sharedInFlight: 0, evictions: 0, invalidations: 0, refusedUnscoped: 1, hitRate: 0.75 };
  const env = { QUANT_ENGINE_URL: "https://qe.example.test", QUANT_ENGINE_TOKEN: "x", QUANT_ENGINE_MODE: "primary" };
  const none = routingCheck(env, stats);
  assert.equal(none.status, "operational");
  assert.match(none.detail, /none \(TypeScript answers\)/);
  assert.match(none.detail, /75\.0% hit rate/);
  assert.match(none.detail, /1 unscoped broker-data writes refused/);
  assert.match(none.action!, /QUANT_PRIMARY_OPS/);
  const some = routingCheck({ ...env, QUANT_PRIMARY_OPS: "options.price" }, stats);
  assert.match(some.detail, /Approved for Python primary: options\.price/);
  assert.equal(some.action, null);
  assert.equal(routingCheck({ QUANT_ENGINE_MODE: "primary" }, stats).status, "not-configured");
});

test("inventory: measured counts from the generated contract, the engine's OpenAPI and its own pattern registry", async () => {
  const { inventoryCheck, engineFamilies, enginePatternCounts } = await import("../lib/readiness-quant.ts");
  const f = engineFamilies();
  assert.ok(f.statistics >= 10 && f.volatility >= 5 && f.derivatives >= 5 && f.riskPortfolioSimulation >= 4, JSON.stringify(f));
  const off = inventoryCheck(null);
  assert.equal(off.status, "operational");
  assert.match(off.detail, /203 distinct indicators: 202 validated across engines, 1 TypeScript-only \(volume\), 0 unvalidated/);
  assert.match(off.detail, /Pattern counts not measured/);
  assert.equal(off.lastVerified, null);
  const bad = inventoryCheck(null, { summary: { indicators: 203, python: 190, validatedMatch: 190, typescriptOnly: ["volume"] } });
  assert.equal(bad.status, "degraded");
  const fake = (async () => new Response(JSON.stringify({ candlestick: { count: 61 }, chart: { count: 24 } }))) as unknown as typeof fetch;
  const p = await enginePatternCounts({ QUANT_ENGINE_URL: "https://qe.example.test", QUANT_ENGINE_TOKEN: "t" }, fake);
  assert.deepEqual(p, { candlestick: 61, chart: 24 });
  assert.match(inventoryCheck(p).detail, /61 candlestick, 24 chart/);
  assert.equal(await enginePatternCounts({}, fake), null);
});
