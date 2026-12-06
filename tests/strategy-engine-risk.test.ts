// Package 6 (4.1A.4.6): Strategy AI engine risk. Positions use the shared conventions; unavailable states say why.
import { test } from "node:test";
import assert from "node:assert/strict";
import { QuantClient } from "../lib/quant/client.ts";
import { CalcRouter } from "../lib/quant/router.ts";
import { strategyEngineRisk, toPositions } from "../lib/intelligence/strategy/engine-risk.ts";
import { RISK_FREE_RATE } from "../lib/options/conventions.ts";

const now = new Date("2026-12-01T04:00:00Z");
const legs = [
  { side: "BUY" as const, right: "CE" as const, strike: 22000, expiry: "2026-12-24", ratio: 1, iv: 0.14 },
  { side: "SELL" as const, right: "CE" as const, strike: 22300, expiry: "2026-12-24", ratio: 1, iv: 0.13 },
];
const G = { delta: 18, gamma: 0.0001, theta: -173, vega: 77, rho: 105, vanna: 1.2, volga: -12, charm: 0.8, speed: 0, zomma: 0, color: 0, veta: 11, ultima: 0.4, epsilon: -105, deltaCash1Pct: 3960, gammaCash1Pct: 2.4 };
function fake(over: Record<string, unknown> = {}) {
  const bodies: unknown[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    bodies.push(JSON.parse(String(init.body)));
    const b = over[path] ?? (path === "/v1/options/positions"
      ? { result: { byUnderlying: { NIFTY: G }, units: { perUnit: "theta ₹/calendar day" } }, provenance: {} }
      : { result: { scenarios: [{ spotShockPct: -5, volShock: 0, daysForward: 0, pnl: -9000, taylorPnl: -9500 }, { spotShockPct: 5, volShock: 0, daysForward: 0, pnl: 12000, taylorPnl: 13000 }], worst: { spotShockPct: -5, volShock: 0, daysForward: 0, pnl: -9000, taylorPnl: -9500 }, best: null, method: "Full revaluation" }, provenance: {} });
    if (b instanceof Error) throw b;
    return new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { router: new CalcRouter(new QuantClient({ baseUrl: "https://qe.example.test", token: "t", timeoutMs: 1000, clientId: "t", fetch: f }), "shadow", () => {}), bodies };
}

test("positions: signs, lots, shared rate and day count; unpriceable legs are refused", () => {
  const p = toPositions(legs, "NIFTY", 22050, 75, 2, now);
  assert.ok(p.positions);
  assert.deepEqual(p.positions.map((x) => [x.kind, x.strike, x.lots, x.lotSize, x.r, x.sigma]), [["CE", 22000, 2, 75, RISK_FREE_RATE, 0.14], ["CE", 22300, -2, 75, RISK_FREE_RATE, 0.13]]);
  assert.equal(p.positions[0].days, (Date.parse("2026-12-24T10:00:00Z") - now.getTime()) / 86_400_000);
  assert.match(toPositions([{ ...legs[0], iv: null }], "NIFTY", 22050, 75, 1, now).reason!, /implied volatility/);
  assert.match(toPositions([{ ...legs[0], expiry: "2026-11-27" }], "NIFTY", 22050, 75, 1, now).reason!, /expired/);
});

test("engine answers: all fourteen Greeks and the scenarios are returned with their units", async () => {
  const { router, bodies } = fake();
  const r = await strategyEngineRisk(router, { legs, underlying: "NIFTY", spot: 22050, lotSize: 75, now });
  assert.ok(r.available);
  assert.equal(r.greeks.ultima, 0.4);
  assert.equal(Object.keys(r.greeks).length, 14);
  assert.equal(r.scenarios.length, 2);
  assert.equal(r.worst?.pnl, -9000);
  assert.equal(r.assumptions.r, RISK_FREE_RATE);
  assert.equal(bodies.length, 2);
});

test("off, withdrawn, failing, incomplete or slow engines are reported, never shown as zero risk", async () => {
  assert.deepEqual(await strategyEngineRisk(null, { legs, underlying: "NIFTY", spot: 22050, lotSize: 75, now }), { available: false, reason: "the quant engine is not enabled" });
  const blocked = new CalcRouter(fake().router["client" as never], "shadow", () => {}, Date.now, { blockedOps: ["options.scenarios"] });
  const b = await strategyEngineRisk(blocked, { legs, underlying: "NIFTY", spot: 22050, lotSize: 75, now });
  assert.equal(b.available, false);
  const down = await strategyEngineRisk(fake({ "/v1/options/positions": new TypeError("fetch failed") }).router, { legs, underlying: "NIFTY", spot: 22050, lotSize: 75, now });
  assert.equal(down.available, false);
  const partial = await strategyEngineRisk(fake({ "/v1/options/positions": { result: { byUnderlying: { NIFTY: { delta: 1 } } } } }).router, { legs, underlying: "NIFTY", spot: 22050, lotSize: 75, now });
  assert.deepEqual(partial, { available: false, reason: "the engine returned an incomplete set of Greeks" });
  assert.equal((await strategyEngineRisk(fake().router, { legs: [], underlying: "NIFTY", spot: 22050, lotSize: 75, now })).available, false);
});
