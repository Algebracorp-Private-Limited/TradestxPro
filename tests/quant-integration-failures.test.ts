// 4.1A.4.12: failure modes of the Package 6 integrations (Equity AI evidence, Strategy AI engine risk) seen from the
// feature, not the client: every failure becomes "unavailable, with a reason" and no value is ever invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { QuantClient } from "../lib/quant/client.ts";
import { CalcRouter } from "../lib/quant/router.ts";
import { strategyEngineRisk } from "../lib/intelligence/strategy/engine-risk.ts";
import { equityQuantEvidence } from "../lib/intelligence/equity/quant-evidence.ts";

const now = new Date("2026-12-01T04:00:00Z");
const legs = [{ side: "BUY" as const, right: "CE" as const, strike: 22000, expiry: "2026-12-24", ratio: 1, iv: 0.14 }];
const args = { legs, underlying: "NIFTY", spot: 22050, lotSize: 75, now };
const bars = Array.from({ length: 300 }, (_, i) => { const c = 100 * Math.exp(0.0005 * i + 0.01 * Math.sin(i / 3)); return { t: 1_700_000_000 + i * 86_400, o: c, h: c * 1.01, l: c * 0.99, c, v: 1e6 }; });

type Reply = { status: number; body: unknown } | Error | "hang";
function routerWith(reply: () => Reply, mode: "shadow" | "primary" = "shadow") {
  let calls = 0;
  const logs: Record<string, unknown>[] = [];
  const f = (async (_url: string, init: RequestInit) => {
    calls++;
    const r = reply();
    if (r === "hang") return new Promise<Response>((_, rej) => init.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    if (r instanceof Error) throw r;
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  const router = new CalcRouter(new QuantClient({ baseUrl: "https://qe.example.test", token: "t", timeoutMs: 200, clientId: "t", fetch: f }), mode, (e) => logs.push(e));
  return { router, logs, calls: () => calls };
}

const unavailable = (r: { available: boolean }) => { assert.equal(r.available, false); return (r as unknown as { reason: string }).reason; };

test("TS-only (engine off): features say the engine is not enabled and make no request", async () => {
  assert.match(unavailable(await strategyEngineRisk(null, args)), /not enabled/);
  const q = await equityQuantEvidence(null, "NSE:T", bars, bars);
  assert.equal(q.trend.available, false);
  assert.equal(q.relative.available, true); // computed in TypeScript, unaffected
});

for (const mode of ["shadow", "primary"] as const) {
  test(`${mode}: service unavailable (503) → unavailable with the engine's reason`, async () => {
    const { router } = routerWith(() => ({ status: 503, body: { error: { code: "unavailable", message: "engine restarting" } } }), mode);
    assert.ok(unavailable(await strategyEngineRisk(router, args)).length > 0);
  });

  test(`${mode}: auth failure (401) → unavailable; the token is never echoed`, async () => {
    const { router, logs } = routerWith(() => ({ status: 401, body: { error: { code: "unauthorized", message: "bad token" } } }), mode);
    const reason = unavailable(await strategyEngineRisk(router, args));
    assert.doesNotMatch(reason + JSON.stringify(logs), /\bt0k3n\b|Bearer t\b/);
  });

  test(`${mode}: invalid response (200 with the wrong shape, or not JSON) → unavailable, nothing invented`, async () => {
    const shape = routerWith(() => ({ status: 200, body: { result: { byUnderlying: { NIFTY: { delta: 1 } } } } }), mode);
    assert.match(unavailable(await strategyEngineRisk(shape.router, args)), /incomplete set of Greeks|no scenarios/);
    const junk = routerWith(() => ({ status: 200, body: "<html>proxy error</html>" }), mode);
    unavailable(await strategyEngineRisk(junk.router, args));
  });

  test(`${mode}: timeout → unavailable within the feature's budget`, async () => {
    const { router } = routerWith(() => "hang", mode);
    const t0 = Date.now();
    unavailable(await strategyEngineRisk(router, { ...args, budgetMs: 150 }));
    assert.ok(Date.now() - t0 < 1000);
  });
}

test("circuit breaker: after repeated transient failures the engine is not called; features say it is paused", async () => {
  const { router, calls, logs } = routerWith(() => new TypeError("fetch failed"));
  for (let i = 0; i < 2; i++) await strategyEngineRisk(router, args); // 2 calls each (Greeks + scenarios) → opens at 3
  assert.ok(logs.some((l) => l.event === "circuit_open"));
  const before = calls();
  assert.match(unavailable(await strategyEngineRisk(router, args)), /paused/);
  assert.equal(calls(), before);
  const q = await equityQuantEvidence(router, "NSE:T", bars, bars);
  assert.match(q.trend.available ? "" : q.trend.reason, /paused/);
});

test("unentitled user and withdrawn calculation: blocked before any request", async () => {
  const { router, calls } = routerWith(() => ({ status: 200, body: {} }));
  const r = await router.engineOnly("options.positions", async () => 1, { entitled: false });
  assert.match(unavailable(r), /not included in your plan/);
  const blocked = new CalcRouter(new QuantClient({ baseUrl: "https://qe.example.test", token: "t", timeoutMs: 200, clientId: "t", fetch: (async () => new Response("{}")) as unknown as typeof fetch }), "shadow", () => {}, Date.now, { blockedOps: ["options.positions"] });
  assert.match(unavailable(await strategyEngineRisk(blocked, args)), /withdrawn/);
  assert.equal(calls(), 0);
});

test("missing data: a leg without implied volatility or a series too short is refused, not estimated", async () => {
  const { router, calls } = routerWith(() => ({ status: 200, body: {} }));
  assert.match(unavailable(await strategyEngineRisk(router, { ...args, legs: [{ ...legs[0], iv: null }] })), /implied volatility/);
  assert.equal(calls(), 0);
  const q = await equityQuantEvidence(router, "NSE:T", bars.slice(0, 10), []);
  for (const k of ["trend", "volatility", "risk"] as const) assert.equal(q[k].available, false);
  assert.equal(q.relative.available, false);
});
