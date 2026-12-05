import { test } from "node:test";
import assert from "node:assert/strict";
import { barConditions, marketPhase, recordObservation, resetRecorder, resetSampling, shadowContracts, shadowIndicators, shadowOptions, shouldSample, type Observation } from "../lib/quant/shadow.ts";
import { evaluateShadow, SHADOW_COVERAGE, type ShadowStats } from "../lib/quant/shadow-report.ts";
import { CalcRouter, compareOptions, localIndicator, localOption } from "../lib/quant/router.ts";
import { QuantClient, QuantError, type OptionResult } from "../lib/quant/client.ts";
import { engineDetail } from "../lib/readiness-quant.ts";
import { syntheticSeries } from "../lib/quant/verify.ts";
import { bsPrice } from "../lib/options/bs.ts";

test("market phase follows the NSE session in IST", () => {
  assert.deepEqual(marketPhase(new Date("2026-12-07T03:30:00Z")), { sessionD: "2026-12-07", phase: "pre-open" }); // 09:00 IST Monday
  assert.equal(marketPhase(new Date("2026-12-07T03:50:00Z")).phase, "opening"); // 09:20
  assert.equal(marketPhase(new Date("2026-12-07T06:00:00Z")).phase, "session"); // 11:30
  assert.equal(marketPhase(new Date("2026-12-07T09:45:00Z")).phase, "closing"); // 15:15
  assert.equal(marketPhase(new Date("2026-12-07T10:30:00Z")).phase, "after-close"); // 16:00
  assert.equal(marketPhase(new Date("2026-12-05T06:00:00Z")).phase, "closed-day"); // Saturday
});

test("sampling: one comparison per key per cooldown", () => {
  resetSampling();
  const env = { QUANT_SHADOW_COOLDOWN_MIN: "10" };
  assert.equal(shouldSample("k", 0, env), true);
  assert.equal(shouldSample("k", 9 * 60_000, env), false);
  assert.equal(shouldSample("other", 9 * 60_000, env), true);
  assert.equal(shouldSample("k", 10 * 60_000, env), true);
});

test("bar conditions classify trending and range-bound series", () => {
  const mk = (f: (i: number) => number) => Array.from({ length: 40 }, (_, i) => ({ t: i * 86_400, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 1 }));
  assert.equal(barConditions(mk((i) => 100 + i)).trend, "trending");
  assert.equal(barConditions(mk((i) => 100 + (i % 2 ? 1 : -1))).trend, "range");
  const intraday = barConditions(mk((i) => 100 + i).map((b, i) => ({ ...b, t: i * 300 })));
  assert.equal(intraday.intraday, true);
});

const chain = (spot: number, sigma: number, days: number) => {
  const rows = [];
  for (let k = 20000; k <= 24000; k += 100) {
    const p = (right: "CE" | "PE") => Math.max(0.05, Math.round(bsPrice({ S: spot, K: k, T: days / 365, r: 0.065, q: 0, sigma, right }) * 100) / 100);
    rows.push({ strike: k, ce: { ltp: p("CE") }, pe: { ltp: p("PE") } });
  }
  return { underlying: "NIFTY", expiry: "2026-12-10", spot, rows };
};

test("shadow contracts: three strikes either side of the money and the extremes; none after expiry", () => {
  const now = new Date("2026-12-07T05:00:00Z");
  const cs = shadowContracts(chain(22000, 0.13, 3.2), now);
  const strikes = [...new Set(cs.map((c) => c.strike))].sort((a, b) => a - b);
  assert.deepEqual(strikes, [20000, 20100, 21700, 21800, 21900, 22000, 22100, 22200, 22300, 23900, 24000]);
  assert.ok(cs.every((c) => c.days > 3 && c.days < 3.3 && c.premium! > 0));
  assert.equal(shadowContracts(chain(22000, 0.13, 3.2), new Date("2026-12-10T11:00:00Z")).length, 0);
});

/** A client whose engine is the app's own TypeScript (agreement), or perturbed (mismatch), or failing. */
function fakeClient(kind: "same" | "perturbed" | "down"): QuantClient {
  const c = new QuantClient({ baseUrl: "https://qe.example.test", token: "t", timeoutMs: 1000, clientId: "test" });
  c.request = (async (_m: string, path: string, body: Record<string, unknown>) => {
    if (kind === "down") throw new QuantError(0, "network", "unreachable", null);
    if (path === "/v1/indicators/batch") {
      const b = body as { data: Parameters<typeof localIndicator>[2]; items: { key: string; indicator: string }[] };
      return { succeeded: b.items.length, failed: 0, results: b.items.map((it) => {
        const out = localIndicator(it.indicator, {}, b.data);
        if (kind === "perturbed" && it.key === "rsi14") out.rsi = out.rsi.map((v) => (v === null ? v : v + 0.5));
        return { key: it.key, ok: true, result: { outputs: out } };
      }) };
    }
    if (path === "/v1/options/price") {
      const b = body as { contracts: Parameters<typeof localOption>[0][] };
      return { results: b.contracts.map(localOption) };
    }
    throw new Error(`unexpected ${path}`);
  }) as QuantClient["request"];
  return c;
}

const bars = (() => {
  const s = syntheticSeries(300);
  return s.close!.map((c, i) => ({ t: s.time![i], o: s.open![i]!, h: s.high![i]!, l: s.low![i]!, c: c!, v: s.volume![i]! }));
})();

test("shadow indicators: agreement, mismatch, engine failure; nothing outside shadow mode", async () => {
  const at = new Date("2026-12-07T06:00:00Z");
  const ok = await shadowIndicators(new CalcRouter(fakeClient("same"), "shadow", () => {}), "NSE:TEST", "1D", bars, at);
  assert.equal(ok?.outcome, "agreed");
  assert.ok(ok!.compared > 1000 && ok!.maxDiff === 0);
  assert.equal(ok?.marketPhase, "session");
  const bad = await shadowIndicators(new CalcRouter(fakeClient("perturbed"), "shadow", () => {}), "NSE:TEST", "1D", bars, at);
  assert.equal(bad?.outcome, "mismatch");
  const down = await shadowIndicators(new CalcRouter(fakeClient("down"), "shadow", () => {}), "NSE:TEST", "1D", bars, at);
  assert.equal(down?.outcome, "engine-error");
  assert.match(down?.errorCode ?? "", /network/);
  assert.equal(await shadowIndicators(new CalcRouter(fakeClient("same"), "primary", () => {}), "NSE:TEST", "1D", bars, at), null);
  assert.equal(await shadowIndicators(new CalcRouter(null, "off"), "NSE:TEST", "1D", bars, at), null);
});

test("shadow options: live premiums compared, with moneyness and expiry-day conditions", async () => {
  const at = new Date("2026-12-10T05:00:00Z"); // expiry day, 10:30 IST
  const o = await shadowOptions(new CalcRouter(fakeClient("same"), "shadow", () => {}), chain(22000, 0.13, 0.2), at);
  assert.equal(o?.outcome, "agreed");
  assert.equal(o?.conditions.expiryDay, true);
  assert.ok((o?.conditions.deepOtm as number) > 0 && (o?.conditions.deepItm as number) > 0);
  // 16:00 IST on the day before expiry: under a day remains, but it is not the expiry session.
  const eve = await shadowOptions(new CalcRouter(fakeClient("same"), "shadow", () => {}), chain(22000, 0.13, 0.75), new Date("2026-12-09T10:30:00Z"));
  assert.ok((eve?.conditions.daysToExpiry as number) < 1);
  assert.equal(eve?.conditions.expiryDay, false);
  // Expiry date, but before the open.
  const early = await shadowOptions(new CalcRouter(fakeClient("same"), "shadow", () => {}), chain(22000, 0.13, 0.3), new Date("2026-12-10T03:00:00Z"));
  assert.equal(early?.conditions.expiryDay, false);
});

test("each comparison records the revision that answered it, even when responses interleave", async () => {
  // Two engine revisions answer concurrently; A's body arrives only after B's headers have been seen.
  let releaseA!: () => void;
  const aBody = new Promise<void>((r) => (releaseA = r));
  const f = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { contracts: Parameters<typeof localOption>[0][] };
    const rev = body.contracts[0].strike === 21000 ? "rev-A" : "rev-B";
    const json = async () => {
      if (rev === "rev-A") await aBody;
      return { results: body.contracts.map(localOption) };
    };
    return { ok: true, status: 200, headers: new Headers({ "x-quant-revision": rev }), json } as unknown as Response;
  }) as typeof fetch;
  const router = new CalcRouter(new QuantClient({ baseUrl: "https://qe.example.test", token: "t", timeoutMs: 1000, clientId: "test", fetch: f }), "shadow", () => {});
  const contract = (strike: number) => ({ underlying: 22000, strike, days: 3, r: 0.065, q: 0, right: "CE" as const, premium: 1000 });
  const a = router.shadowCompare("options.price", () => [localOption(contract(21000))], async (c) => (await c.optionsPrice({ contracts: [contract(21000)] })).results as OptionResult[], compareOptions);
  await new Promise((r) => setTimeout(r, 0));
  const b = await router.shadowCompare("options.price", () => [localOption(contract(23000))], async (c) => (await c.optionsPrice({ contracts: [contract(23000)] })).results as OptionResult[], compareOptions);
  releaseA();
  assert.equal(b?.engineRevision, "rev-B");
  assert.equal((await a)?.engineRevision, "rev-A");
});

test("recording: skipped without migration 008, inserted with it", async () => {
  const obs = (await shadowIndicators(new CalcRouter(fakeClient("same"), "shadow", () => {}), "NSE:TEST", "1D", bars, new Date("2026-12-07T06:00:00Z"))) as Observation;
  const calls: string[] = [];
  const sql = (exists: boolean) => {
    const f = ((strings: TemplateStringsArray) => {
      const q = strings.join("?");
      calls.push(q);
      return Promise.resolve(q.includes("to_regclass") ? [{ t: exists ? "quant_shadow_observations" : null }] : []);
    }) as unknown as Parameters<typeof recordObservation>[1] extends () => Promise<infer S> ? S : never;
    (f as unknown as { json: (x: unknown) => unknown }).json = (x) => x;
    return async () => f;
  };
  resetRecorder();
  assert.equal(await recordObservation(obs, sql(false), 0), false);
  // Migration 008 applied while the process runs: picked up after the re-check interval, no restart.
  assert.equal(await recordObservation(obs, sql(true), 60_000), false, "not re-queried within 5 minutes");
  assert.equal(await recordObservation(obs, sql(true), 5 * 60_000), true);
  assert.ok(calls.some((q) => q.includes("INSERT INTO quant_shadow_observations")));
  const lookups = calls.filter((q) => q.includes("to_regclass")).length;
  assert.equal(await recordObservation(obs, sql(true), 6 * 60_000), true);
  assert.equal(calls.filter((q) => q.includes("to_regclass")).length, lookups, "a found table is not looked up again");
});

const stats = (over: Partial<ShadowStats> = {}): ShadowStats => ({
  total: 500, agreed: 500, mismatch: 0, engineError: 0, timeout: 0, firstAt: new Date("2026-11-01T04:00:00Z"), lastAt: new Date("2026-11-20T09:00:00Z"), firstCompletedAt: new Date("2026-11-01T04:00:00Z"), sessions: 14, byOp: {},
  pyMs: { p50: 40, p95: 90, p99: 150 }, tsMsP50: 3, coverage: Object.fromEntries(SHADOW_COVERAGE.map((c) => [c.id, 5])), ...over,
});

test("acceptance: 14 days, 10 sessions, every condition covered, no mismatches", () => {
  const now = new Date("2026-11-21T00:00:00Z");
  assert.equal(evaluateShadow(stats({ total: 0, firstAt: null }), now).status, "not-started");
  assert.equal(evaluateShadow(stats(), now).status, "criteria-met");
  assert.equal(evaluateShadow(stats({ sessions: 9 }), now).status, "in-progress");
  assert.equal(evaluateShadow(stats({ firstCompletedAt: new Date("2026-11-10T04:00:00Z") }), now).status, "in-progress");
  const gap = evaluateShadow(stats({ coverage: { ...stats().coverage, expiryDay: 0 } }), now);
  assert.equal(gap.status, "in-progress");
  assert.match(gap.summary, /Not yet covered: Expiry session/);
  assert.equal(evaluateShadow(stats({ mismatch: 1, agreed: 499 }), now).status, "discrepancies");
});

test("failed engine calls never satisfy the criteria", () => {
  const now = new Date("2026-11-21T00:00:00Z");
  // Every call failed: no completed comparison, so the period has not started however long it has run.
  const allFailed = evaluateShadow(stats({ agreed: 0, engineError: 500, firstCompletedAt: null }), now);
  assert.equal(allFailed.status, "in-progress");
  assert.equal(allFailed.days, 0);
  assert.match(allFailed.summary, /none completed/);
  // Completed comparisons cover everything, but too many calls failed.
  assert.equal(evaluateShadow(stats({ total: 1000, agreed: 500, engineError: 400, timeout: 100 }), now).status, "in-progress");
  assert.equal(evaluateShadow(stats({ total: 526, agreed: 500, engineError: 26 }), now).status, "criteria-met"); // 4.9%
});

test("readiness detail reports revision, commit, versions and the worker's counters", () => {
  const d = engineDetail({
    status: "ready", engine: "python-numpy", engineVersion: "0.2.0", libraries: { python: "3.12.3", numpy: "2.5.5" }, indicators: 121, limits: {},
    deployment: { service: "quant-engine", revision: "quant-engine-00003-xyz", commit: "abcdef1234", python: "3.12.3" },
    stats: { scope: "", startedAt: "", uptimeS: 600, requests: 10, calculations: 8, calculationFailures: 1, authFailures: 2, rateLimited: 0, lastSuccessfulCalculation: "2026-12-05T06:00:00+00:00", lastFailedCalculation: null, latencyMs: { samples: 8, p50: 12, p95: 40, p99: 41 } },
  }, 120, "shadow");
  assert.match(d, /Revision quant-engine-00003-xyz, commit abcdef1/);
  assert.match(d, /8 calculations, 1 failed, 2 refused for authentication/);
  assert.match(d, /p95 40 ms/);
  assert.match(engineDetail({ status: "ready", engine: "e", engineVersion: "1", libraries: {}, indicators: 1, limits: {} }, 5, "off"), /not reported/);
});

test("register on Postgres: migration 008, recorded observations, aggregates and verdict", { skip: (await import("./helpers/test-db.ts")).noDbReason }, async () => {
  const { freshDb } = await import("./helpers/test-db.ts");
  const { shadowStats } = await import("../lib/quant/shadow-report.ts");
  const sql = await freshDb("quant_shadow");
  try {
    const base = (await shadowIndicators(new CalcRouter(fakeClient("same"), "shadow", () => {}), "NSE:TEST", "1D", bars, new Date("2026-11-02T04:00:00Z"))) as Observation;
    const opt = (await shadowOptions(new CalcRouter(fakeClient("same"), "shadow", () => {}), chain(22000, 0.13, 0.2), new Date("2026-12-10T05:00:00Z"))) as Observation;
    const bad = (await shadowIndicators(new CalcRouter(fakeClient("perturbed"), "shadow", () => {}), "NSE:BAD", "5m", bars.map((b, i) => ({ ...b, t: i * 300 })), new Date("2026-11-20T09:50:00Z"))) as Observation;
    const down = (await shadowIndicators(new CalcRouter(fakeClient("down"), "shadow", () => {}), "NSE:X", "1D", bars, new Date("2026-11-03T06:00:00Z"))) as Observation;
    resetRecorder();
    for (const o of [base, opt, bad, down]) assert.equal(await recordObservation(o, async () => sql as never), true);
    const s = await shadowStats(sql as never);
    assert.ok(s);
    assert.equal(s!.total, 4);
    assert.deepEqual([s!.agreed, s!.mismatch, s!.engineError], [2, 1, 1]);
    assert.equal(s!.sessions, 3); // 2026-11-02, 11-20, 12-10; the failed call on 11-03 does not count
    assert.equal(s!.coverage.intraday, 1);
    assert.equal(s!.coverage.daily, 1); // the failed daily attempt does not count toward coverage
    assert.equal(s!.firstCompletedAt?.toISOString(), base.at.toISOString());
    assert.equal(s!.coverage.closing, 1);
    assert.equal(s!.coverage.expiryDay, 1);
    assert.ok(s!.pyMs.p50 !== null);
    const [row] = await sql<{ max_diff: number | null; error_code: string | null }[]>`SELECT max_diff, error_code FROM quant_shadow_observations WHERE outcome = 'engine-error'`;
    assert.equal(row.max_diff, null);
    assert.match(row.error_code ?? "", /network/);
    assert.equal(evaluateShadow(s!, new Date("2026-12-11T00:00:00Z")).status, "discrepancies");
  } finally {
    await sql.end();
  }
});
