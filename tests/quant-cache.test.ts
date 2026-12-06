// Package 5 (4.1A.4.2–4.4): routing policy, calculation cache and batch indicators.
import { test } from "node:test";
import assert from "node:assert/strict";
import { QuantClient } from "../lib/quant/client.ts";
import { CalcRouter, localIndicator, policyFromEnv, type BatchItemIn } from "../lib/quant/router.ts";
import { CacheScopeError, CalcCache, contentVersion, stableJson, type CacheKey } from "../lib/quant/cache.ts";

type Body = { items: { key: string; indicator: string }[] };
type Call = { url: string; body: Body };
function engine(respond: (url: string, body: Body) => { status: number; json: unknown } | Error, delayMs = 0) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    const r = respond(url, body);
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { client: new QuantClient({ baseUrl: "https://qe.example.test", token: "t", timeoutMs: 1000, clientId: "test", fetch: f }), calls };
}
const silent = () => {};
const contract = { underlying: 42, strike: 40, days: 182.5, r: 0.1, right: "CE" as const, sigma: 0.2 };
const closes = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 4) * 5 + i * 0.1);
const key = (over: Partial<CacheKey> = {}): CacheKey => ({ op: "indicator.rsi", instrument: "NSE:TCS", dataVersion: "v1", timeframe: "1D", params: { length: 14 }, engine: "typescript", source: "eod", scope: "public", freshness: "eod", ...over });

// ------------------------------------------------------------------ routing policy
test("policy: nothing is approved for primary unless listed; the decision says why", () => {
  const { client } = engine(() => ({ status: 200, json: {} }));
  const env = policyFromEnv({});
  assert.deepEqual(env.primaryOps, []);
  const r = new CalcRouter(client, "primary", silent, Date.now, env);
  assert.deepEqual(r.decide("options.price"), { engine: "typescript", reason: "options.price is not approved for Python primary" });

  const approved = new CalcRouter(client, "primary", silent, Date.now, policyFromEnv({ QUANT_PRIMARY_OPS: "options.price, indicator.*", QUANT_BLOCKED_OPS: "indicator.tailratio" }));
  assert.equal(approved.decide("options.price").engine, "python");
  assert.equal(approved.decide("indicator.rsi").engine, "python", "prefix approval");
  assert.equal(approved.decide("indicator.tailratio").engine, "typescript", "blocked beats approved");
  assert.match(approved.decide("indicator.tailratio").reason, /blocked/);
  assert.equal(approved.decide("patterns.chart").engine, "typescript");
  // small interactive requests stay local (chart redraws); large ones go to the engine
  assert.match(approved.decide("indicator.rsi", { interactive: true, points: 500 }).reason, /locally/);
  assert.equal(approved.decide("indicator.rsi", { interactive: true, points: 50_000 }).engine, "python");
  // a latency budget below the engine round trip keeps it local
  assert.match(approved.decide("options.price", { latencyBudgetMs: 20 }).reason, /latency budget/);
  // inputs larger than one engine call
  assert.match(approved.decide("options.price", { points: 3_000_000 }).reason, /exceeds/);
  assert.equal(new CalcRouter(client, "shadow", silent).decide("options.price").shadow, true);
  assert.equal(new CalcRouter(null, "primary", silent).decide("options.price").engine, "typescript");
});

test("policy: a calculation not approved for primary never calls the engine and is labelled", async () => {
  const { client, calls } = engine(() => ({ status: 200, json: { results: [], conventions: "", provenance: {} } }));
  const r = await new CalcRouter(client, "primary", silent, Date.now, { primaryOps: [] }).optionsPrice([contract]);
  assert.equal(calls.length, 0);
  assert.equal(r.source, "typescript");
  assert.match(r.decision!, /not approved/);
  assert.ok(r.computedAt && !Number.isNaN(Date.parse(r.computedAt)));
});

test("engine-only: unavailable with a reason when blocked, not entitled or too large; never a fabricated value", async () => {
  const { client, calls } = engine(() => ({ status: 200, json: { result: { x: 1 }, provenance: {} } }));
  const r = new CalcRouter(client, "primary", silent, Date.now, { blockedOps: ["stats.garch"], maxPointsPerCall: 1000 });
  assert.deepEqual(await r.engineOnly("stats.garch", (c) => c.garch({} as never)), { available: false, reason: "stats.garch is withdrawn pending validation." });
  assert.deepEqual(await r.engineOnly("risk.var", (c) => c.valueAtRisk({} as never), { entitled: false }), { available: false, reason: "This analysis is not included in your plan." });
  const big = await r.engineOnly("risk.var", (c) => c.valueAtRisk({} as never), { points: 5000 });
  assert.equal(big.available, false);
  assert.equal(calls.length, 0);
  const ok = await r.engineOnly("risk.var", (c) => c.valueAtRisk({} as never), { entitled: true });
  assert.equal(ok.available, true);
  assert.match((ok as { decision: string }).decision, /engine-only/);
});

// ------------------------------------------------------------------ cache
test("cache: every input that changes the answer is in the key", () => {
  const c = new CalcCache();
  c.set(key(), 1);
  assert.equal(c.get(key())?.value, 1);
  for (const over of [{ dataVersion: "v2" }, { timeframe: "1W" }, { params: { length: 15 } }, { engine: "python" }, { engineVersion: "0.2" }, { modelVersion: "m2" }, { source: "nse" }, { instrument: "NSE:INFY" }, { asOf: 5 }] as Partial<CacheKey>[])
    assert.equal(c.get(key(over)), undefined, JSON.stringify(over));
  // parameter order does not matter
  c.set(key({ params: { a: 1, b: 2 } }), 7);
  assert.equal(c.get(key({ params: { b: 2, a: 1 } }))?.value, 7);
  assert.equal(stableJson({ b: [1, { d: 1, c: NaN }], a: undefined }), '{"b":[1,{"c":"NaN","d":1}]}');
  assert.equal(contentVersion({ x: [1, 2] }), contentVersion({ x: [1, 2] }));
  assert.notEqual(contentVersion({ x: [1, 2] }), contentVersion({ x: [1, 3] }));
});

test("cache: broker-derived results are per user and never shared", () => {
  const c = new CalcCache();
  assert.throws(() => c.set(key({ source: "dhan", scope: "public" }), 1), CacheScopeError);
  assert.throws(() => c.get(key({ source: "Kite", scope: "public" })), CacheScopeError);
  c.set(key({ source: "dhan", scope: "user:alice" }), "alice's");
  assert.equal(c.get(key({ source: "dhan", scope: "user:alice" }))?.value, "alice's");
  assert.equal(c.get(key({ source: "dhan", scope: "user:bob" })), undefined, "another user never sees it");
  assert.equal(c.stats().refusedUnscoped, 2);
});

test("cache: live results expire quickly and are always labelled cached with their computation time", () => {
  let t = 1_000_000;
  const c = new CalcCache({ now: () => t });
  c.set(key({ freshness: "live" }), 42, t, 60_000); // a caller asking for a minute still gets the live cap
  t += 1_000;
  const hit = c.get<number>(key({ freshness: "live" }))!;
  assert.deepEqual([hit.value, hit.cached, hit.ageMs, hit.computedAt], [42, true, 1000, new Date(1_000_000).toISOString()]);
  t += 1_500;
  assert.equal(c.get(key({ freshness: "live" })), undefined, "older than the live lifetime");
  assert.equal(CalcCache.fromEnv({ QUANT_CACHE_LIVE_TTL_MS: "600000" })["ttl"].live, 10_000, "live lifetime is capped at 10 s");
  c.set(key({ freshness: "eod" }), 1, t);
  t += 6 * 3600_000;
  assert.equal(c.get(key({ freshness: "eod" })), undefined);
});

test("cache: concurrent identical requests share one computation; failures are not cached", async () => {
  const c = new CalcCache();
  let runs = 0;
  const slow = () => new Promise<number>((r) => setTimeout(() => r(++runs), 20));
  const [a, b, d] = await Promise.all([c.getOrCompute(key(), slow), c.getOrCompute(key(), slow), c.getOrCompute(key(), slow)]);
  assert.equal(runs, 1);
  assert.deepEqual([a.value, b.value, d.value], [1, 1, 1]);
  assert.deepEqual([a.cached, b.cached, d.cached], [false, true, true]);
  assert.equal((await c.getOrCompute(key(), slow)).cached, true);
  assert.equal(runs, 1);
  const s = c.stats();
  assert.deepEqual([s.misses, s.sharedInFlight, s.hits], [1, 2, 1]);
  assert.equal(s.hitRate, 0.75);

  let fails = 0;
  const boom = async () => {
    fails++;
    throw new Error("engine down");
  };
  await assert.rejects(c.getOrCompute(key({ op: "x" }), boom));
  await assert.rejects(c.getOrCompute(key({ op: "x" }), boom));
  assert.equal(fails, 2, "a failure is recomputed, not replayed");
});

test("cache: invalidation by instrument and by data version; LRU bound", () => {
  const c = new CalcCache({ maxEntries: 3 });
  c.set(key({ dataVersion: "v1" }), 1);
  c.set(key({ dataVersion: "v2" }), 2);
  c.set(key({ instrument: "NSE:INFY" }), 3);
  assert.equal(c.invalidateStale("NSE:TCS", "v2"), 1);
  assert.equal(c.get(key({ dataVersion: "v2" }))?.value, 2);
  assert.equal(c.invalidate("NSE:TCS"), 1);
  c.set(key({ op: "a" }), 1);
  c.set(key({ op: "b" }), 1);
  c.set(key({ op: "c" }), 1);
  assert.equal(c.stats().entries, 3);
  assert.equal(c.get(key({ instrument: "NSE:INFY" })), undefined, "least recently used was evicted");
  assert.ok(c.stats().evictions >= 1);
});

// ------------------------------------------------------------------ batch indicators
const item = (k: string, id: string, params: Record<string, number>, instrument = "NSE:TCS", c = closes): BatchItemIn => ({ key: k, id, params, series: { close: c }, instrument, dataVersion: `${c.length}:${c[c.length - 1]}`, timeframe: "1D", source: "eod" });

test("batch: several indicators × several instruments, identical items computed once, cache reused", async () => {
  const { client, calls } = engine(() => ({ status: 200, json: {} }));
  const cache = new CalcCache();
  const r = new CalcRouter(client, "primary", silent, Date.now, { primaryOps: [] }, cache);
  const other = closes.map((x) => x * 2);
  const items = [item("tcs|rsi", "rsi", { length: 14 }), item("tcs|sma", "sma", { length: 5 }), item("tcs|rsi-again", "rsi", { length: 14 }), item("infy|rsi", "rsi", { length: 14 }, "NSE:INFY", other)];
  const out = await r.indicators(items);
  assert.equal(calls.length, 0, "not approved: TypeScript");
  assert.equal(out.size, 4);
  const rsi = out.get("tcs|rsi")!;
  assert.ok(rsi.ok);
  assert.deepEqual(rsi.value, localIndicator("rsi", { length: 14 }, { close: closes } as never));
  assert.deepEqual(out.get("tcs|rsi-again"), rsi, "duplicate item shares the result");
  assert.equal(cache.stats().entries, 3, "three distinct calculations");
  const again = await r.indicators(items);
  assert.ok(again.get("infy|rsi")!.ok && (again.get("infy|rsi") as { cached?: boolean }).cached);
  assert.equal(cache.stats().hits, 3);
});

test("batch: approved items go to the engine in one request; a failing engine falls back per chunk and says so", async () => {
  const outputs = (b: Body) => ({ results: b.items.map((it) => (it.indicator === "nosuch" ? { key: it.key, ok: false, error: { code: "not_found", message: "unknown indicator" } } : { key: it.key, ok: true, result: { indicator: it.indicator, outputs: { v: [1, 2] }, params: {} } })), succeeded: 1, failed: 1 });
  const ok = engine((_u, b) => ({ status: 200, json: outputs(b) }));
  const r = new CalcRouter(ok.client, "primary", silent, Date.now, { primaryOps: ["indicator.*"] }, new CalcCache());
  const out = await r.indicators([item("a", "rsi", { length: 14 }), item("b", "sma", { length: 5 }), item("c", "nosuch", {})]);
  assert.equal(ok.calls.length, 1);
  assert.match(ok.calls[0].url, /\/v1\/indicators\/batch$/);
  assert.equal(ok.calls[0].body.items.length, 3);
  assert.deepEqual(out.get("a"), { ok: true, value: { v: [1, 2] }, source: "python", decision: "indicator.rsi approved for Python primary", computedAt: (out.get("a") as { computedAt: string }).computedAt });
  assert.deepEqual(out.get("c"), { ok: false, error: "unknown indicator", source: "python", decision: "engine rejected the item" });

  const down = engine(() => ({ status: 503, json: { error: { code: "unavailable", message: "down" } } }));
  const r2 = new CalcRouter(down.client, "primary", silent, Date.now, { primaryOps: ["indicator.*"] });
  const fb = await r2.indicators([item("a", "rsi", { length: 14 })]);
  const a = fb.get("a")!;
  assert.ok(a.ok);
  assert.equal(a.source, "typescript");
  assert.match((a as { fallback?: string }).fallback!, /computed in TypeScript/);
  assert.deepEqual(a.value, localIndicator("rsi", { length: 14 }, { close: closes } as never));
});

test("batch: engine requests are split to stay within the engine's per-call limit", async () => {
  const { client, calls } = engine((_u, b) => ({ status: 200, json: { results: b.items.map((it) => ({ key: it.key, ok: true, result: { indicator: it.indicator, outputs: {}, params: {} } })), succeeded: b.items.length, failed: 0 } }));
  const r = new CalcRouter(client, "primary", silent, Date.now, { primaryOps: ["*"], maxPointsPerCall: 150 });
  const items = Array.from({ length: 5 }, (_, i) => item(`k${i}`, "sma", { length: i + 2 }));
  const out = await r.indicators(items);
  assert.equal(out.size, 5);
  assert.deepEqual(calls.map((c) => c.body.items.length), [2, 2, 1], "60 values each, at most 150 per call");
});

test("batch: an engine-only call with a cache key is shared by concurrent callers", async () => {
  const { client, calls } = engine(() => ({ status: 200, json: { result: { detections: [] }, provenance: {} } }), 20);
  const r = new CalcRouter(client, "primary", silent, Date.now, {}, new CalcCache());
  const as = { instrument: "NSE:TCS", dataVersion: "v1", timeframe: "1D", source: "eod", scope: "public" as const, freshness: "eod" as const };
  const [a, b] = await Promise.all([r.engineOnly("patterns.chart", (c) => c.chartPatterns({} as never), {}, as), r.engineOnly("patterns.chart", (c) => c.chartPatterns({} as never), {}, as)]);
  assert.equal(calls.length, 1);
  assert.ok(a.available && b.available);
  assert.equal((b as { cached?: boolean }).cached, true);
});

// ------------------------------------------------------------------ review fixes (PR #47)
test("batch: same instrument and data version on different timeframes or sources are not merged", async () => {
  const r = new CalcRouter(null, "off", silent, Date.now, {}, new CalcCache());
  const base = { id: "sma", params: { length: 2 }, instrument: "NSE:TCS", dataVersion: "3:t" };
  const out = await r.indicators([
    { ...base, key: "d", series: { close: [1, 2, 3] }, timeframe: "1D", source: "eod" },
    { ...base, key: "w", series: { close: [10, 20, 30] }, timeframe: "1W", source: "eod" },
    { ...base, key: "n", series: { close: [100, 200, 300] }, timeframe: "1D", source: "nse" },
    // broker data without a user scope: computed, never cached, and the batch does not fail
    { ...base, key: "b", series: { close: [5, 6, 7] }, timeframe: "1D", source: "dhan" },
  ]);
  const v = (k: string) => (out.get(k) as unknown as { value: { sma: (number | null)[] } }).value.sma;
  assert.deepEqual(v("d"), [null, 1.5, 2.5]);
  assert.deepEqual(v("w"), [null, 15, 25]);
  assert.deepEqual(v("n"), [null, 150, 250]);
  assert.deepEqual(v("b"), [null, 5.5, 6.5]);
});

test("batch: chunks are sized by the values the engine returns (bars × outputs); a 413 splits the chunk", async () => {
  const { outputPoints } = await import("../lib/quant/router.ts");
  const hl = { high: Array.from({ length: 100 }, (_, i) => 110 + i), low: Array.from({ length: 100 }, (_, i) => 90 + i) };
  const fib = (i: number) => ({ key: `f${i}`, id: "fibretrace", params: { length: 10 + i }, series: hl, instrument: "X", dataVersion: "v" });
  const outs = outputPoints(fib(0));
  assert.ok(outs >= 600, `fibretrace has several outputs (${outs})`);
  const ok = (b: Body) => ({ status: 200, json: { results: b.items.map((it) => ({ key: it.key, ok: true, result: { indicator: it.indicator, outputs: {}, params: {} } })), succeeded: b.items.length, failed: 0 } });
  const sized = engine((_u, b) => ok(b));
  // 1,000 input values per call would admit all four (800 inputs), but they return 4 × outs values
  await new CalcRouter(sized.client, "primary", silent, Date.now, { primaryOps: ["*"], maxPointsPerCall: outs * 2 }).indicators([0, 1, 2, 3].map(fib));
  assert.deepEqual(sized.calls.map((c) => c.body.items.length), [2, 2]);

  // The engine still says too large (its own count): the chunk is halved and retried; nothing fails.
  const strict = engine((_u, b) => (b.items.length > 1 ? { status: 413, json: { error: { code: "payload_too_large", message: "too large" } } } : ok(b)));
  const out = await new CalcRouter(strict.client, "primary", silent, Date.now, { primaryOps: ["*"] }).indicators([0, 1, 2].map(fib));
  assert.deepEqual([...out.values()].map((x) => x.ok), [true, true, true]);
  assert.deepEqual(strict.calls.map((c) => c.body.items.length), [3, 2, 1, 1, 1]);
});

test("pattern evidence: the cache key changes when any candle is corrected, not only the last close", async () => {
  const { patternEvidence } = await import("../lib/intelligence/market-scan/patterns.ts");
  const { client, calls } = engine(() => ({ status: 200, json: { result: { detections: [] }, provenance: {} } }));
  const r = new CalcRouter(client, "primary", silent, Date.now, {}, new CalcCache());
  const bars = Array.from({ length: 80 }, (_, i) => ({ t: 1_700_000_000 + i * 86400, o: 100 + i, h: 102 + i, l: 99 + i, c: 101 + i, v: 1000 }));
  await patternEvidence(r, bars, 20, "NSE:TCS");
  await patternEvidence(r, bars, 20, "NSE:TCS");
  assert.equal(calls.length, 1, "unchanged bars reuse the cached result");
  const corrected = bars.map((b, i) => (i === 30 ? { ...b, h: b.h + 5 } : b));
  await patternEvidence(r, corrected, 20, "NSE:TCS");
  assert.equal(calls.length, 2, "a corrected historical high is a new data version");
  const lastHigh = bars.map((b, i) => (i === 79 ? { ...b, h: b.h + 1 } : b));
  await patternEvidence(r, lastHigh, 20, "NSE:TCS");
  assert.equal(calls.length, 3, "a corrected latest high with the same close is a new data version");
});

test("batch in shadow mode: the engine computes the same items, TypeScript values are returned, mismatches logged", async () => {
  const sma = (c: number[]) => localIndicator("sma", { length: 2 }, { close: c } as never);
  const its = [item("a", "sma", { length: 2 }, "NSE:A", [1, 2, 3, 4]), item("b", "sma", { length: 2 }, "NSE:B", [5, 6, 7, 8])];
  const reply = (perturb: number) => (b: Body) => ({ status: 200, json: { results: b.items.map((it) => {
    const src = it.key === "a" ? [1, 2, 3, 4] : [5, 6, 7, 8];
    return { key: it.key, ok: true, result: { indicator: "sma", outputs: { sma: sma(src).sma.map((v) => (v === null ? null : v + perturb)) }, params: {} } };
  }), succeeded: 2, failed: 0 } });

  const same = engine((_u, b) => reply(0)(b));
  const logs: Record<string, unknown>[] = [];
  const out = await new CalcRouter(same.client, "shadow", (e) => logs.push(e)).indicators(its);
  assert.equal(same.calls.length, 1, "one engine batch for the shadow comparison");
  const a = out.get("a") as { value: unknown; source: string; shadow?: { agreed: boolean; compared: number } };
  assert.equal(a.source, "typescript");
  assert.deepEqual(a.value, sma([1, 2, 3, 4]));
  assert.equal(a.shadow?.agreed, true);
  assert.equal(a.shadow?.compared, 3);
  assert.equal(logs.length, 0);

  const off = engine((_u, b) => reply(0.5)(b));
  const out2 = await new CalcRouter(off.client, "shadow", (e) => logs.push(e)).indicators(its);
  const b2 = out2.get("b") as { value: unknown; shadow?: { agreed: boolean } };
  assert.deepEqual(b2.value, sma([5, 6, 7, 8]), "TypeScript values are returned, never the engine's");
  assert.equal(b2.shadow?.agreed, false);
  assert.ok(logs.some((e) => e.event === "shadow_mismatch"));

  const down = engine(() => new TypeError("fetch failed"));
  const out3 = await new CalcRouter(down.client, "shadow", silent).indicators(its);
  const a3 = out3.get("a") as { ok: boolean; value: unknown; shadow?: unknown };
  assert.deepEqual([a3.ok, a3.value, a3.shadow], [true, sma([1, 2, 3, 4]), undefined]);
});

test("batch in shadow mode: cached TypeScript values are still compared with the engine", async () => {
  const sma = (c: number[]) => localIndicator("sma", { length: 2 }, { close: c } as never);
  const its = [item("a", "sma", { length: 2 }, "NSE:A", [1, 2, 3, 4])];
  let fail = true;
  const eng = engine((_u, b) => {
    if (fail) return new TypeError("fetch failed");
    return { status: 200, json: { results: b.items.map((it) => ({ key: it.key, ok: true, result: { indicator: "sma", outputs: { sma: sma([1, 2, 3, 4]).sma.map((v) => (v === null ? null : v + 0.5)) }, params: {} } })), succeeded: 1, failed: 0 } };
  });
  const logs: Record<string, unknown>[] = [];
  const r = new CalcRouter(eng.client, "shadow", (e) => logs.push(e), Date.now, {}, new CalcCache());
  const first = (await r.indicators(its)).get("a") as { shadow?: unknown };
  assert.equal(first.shadow, undefined, "the first comparison failed transiently");
  fail = false;
  const second = (await r.indicators(its)).get("a") as { cached?: boolean; value: unknown; shadow?: { agreed: boolean } };
  assert.equal(second.cached, true, "the TypeScript value came from the cache");
  assert.deepEqual(second.value, sma([1, 2, 3, 4]));
  assert.equal(second.shadow?.agreed, false, "the cached value was compared and the mismatch reported");
  assert.equal(eng.calls.length, 2, "each shadow batch reaches the engine");
  assert.ok(logs.some((e) => e.event === "shadow_mismatch"));
});

test("withdrawn calculations are not sent to the engine by production shadow comparisons either", async () => {
  const { client, calls } = engine(() => ({ status: 200, json: { results: [], conventions: "", provenance: {} } }));
  const r = new CalcRouter(client, "shadow", silent, Date.now, { blockedOps: ["options.price"] });
  const res = await r.shadowCompare("options.price", () => [], async (c) => (await c.optionsPrice({ contracts: [] })).results, () => ({ compared: 0, maxDiff: 0 }));
  assert.equal(res, null);
  assert.equal(calls.length, 0);
  const other = await r.shadowCompare("indicators.core", () => [], async () => [], () => ({ compared: 0, maxDiff: 0 }));
  assert.equal(other?.outcome, "agreed", "other calculations are still compared");
});

test("production shadow indicators leave out individually withdrawn indicators", async () => {
  const { shadowIndicators, SHADOW_INDICATORS } = await import("../lib/quant/shadow.ts");
  const { syntheticSeries } = await import("../lib/quant/verify.ts");
  const s = syntheticSeries(120);
  const bars = s.close!.map((c, i) => ({ t: s.time![i], o: s.open![i]!, h: s.high![i]!, l: s.low![i]!, c: c!, v: s.volume![i]! }));
  const { client, calls } = engine((_u, b) => ({ status: 200, json: { results: b.items.map((it) => ({ key: it.key, ok: false, error: { code: "x", message: "x" } })), succeeded: 0, failed: b.items.length } }));
  await shadowIndicators(new CalcRouter(client, "shadow", silent, Date.now, { blockedOps: ["indicator.rsi"] }), "NSE:T", "1D", bars, new Date("2026-12-07T06:00:00Z"));
  assert.equal(calls.length, 1);
  const sent = calls[0].body.items.map((it) => it.indicator);
  assert.ok(!sent.includes("rsi"), "withdrawn RSI is not sent");
  assert.equal(sent.length, SHADOW_INDICATORS.filter((it) => it.indicator !== "rsi").length);
  const all = engine(() => ({ status: 200, json: {} }));
  const none = await shadowIndicators(new CalcRouter(all.client, "shadow", silent, Date.now, { blockedOps: ["indicator.*"] }), "NSE:T", "1D", bars, new Date("2026-12-07T06:00:00Z"));
  assert.equal(none, null);
  assert.equal(all.calls.length, 0);
});

test("batch: once the circuit opens, remaining chunks are computed locally without calling the engine", async () => {
  const down = engine(() => new TypeError("fetch failed"));
  const r = new CalcRouter(down.client, "primary", silent, Date.now, { primaryOps: ["*"], maxPointsPerCall: 60 });
  const items = Array.from({ length: 5 }, (_, i) => item(`k${i}`, "sma", { length: i + 2 }));
  const out = await r.indicators(items);
  assert.equal(down.calls.length, 3, "three failures open the circuit; chunks 4 and 5 are not sent");
  for (const [, v] of out) {
    assert.ok(v.ok);
    assert.equal(v.source, "typescript");
    assert.match((v as { fallback?: string }).fallback!, /TypeScript/);
  }
  assert.match((out.get("k4") as { fallback?: string }).fallback!, /circuit open/);
});
