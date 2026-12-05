import { test } from "node:test";
import assert from "node:assert/strict";
import { QuantClient, QuantError, quantConfigFromEnv } from "../lib/quant/client.ts";
import { CalcRouter, localIndicator, localOption, quantMode } from "../lib/quant/router.ts";
import { bsGreeks, bsPrice } from "../lib/options/bs.ts";

type Call = { url: string; init: RequestInit };
function fakeFetch(respond: (url: string, body: unknown) => { status: number; json: unknown } | Error) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = respond(url, init.body ? JSON.parse(String(init.body)) : undefined);
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { f, calls };
}
const cfg = (f: typeof fetch) => ({ baseUrl: "https://qe.example.test", token: "t0k3n", timeoutMs: 1000, clientId: "tradestxpro-web", fetch: f });
const contract = { underlying: 42, strike: 40, days: 182.5, r: 0.1, right: "CE" as const, sigma: 0.2 };
const silent = () => {};

test("configuration: needs URL and token, HTTPS except localhost; mode defaults to off", () => {
  assert.equal(quantConfigFromEnv({}), null);
  assert.equal(quantConfigFromEnv({ QUANT_ENGINE_URL: "http://qe.example.test", QUANT_ENGINE_TOKEN: "x" }), null);
  assert.equal(quantConfigFromEnv({ QUANT_ENGINE_URL: "http://localhost:8080/", QUANT_ENGINE_TOKEN: "x" })?.baseUrl, "http://localhost:8080");
  assert.equal(quantConfigFromEnv({ QUANT_ENGINE_URL: "https://qe.example.test", QUANT_ENGINE_TOKEN: "x", QUANT_ENGINE_TIMEOUT_MS: "999999" })?.timeoutMs, 30_000);
  assert.equal(quantMode({}), "off");
  assert.equal(quantMode({ QUANT_ENGINE_MODE: "Primary" }), "primary");
  assert.equal(quantMode({ QUANT_ENGINE_MODE: "bogus" }), "off");
  assert.equal(CalcRouter.fromEnv({ QUANT_ENGINE_MODE: "primary" }).mode, "off", "no engine configured => off");
});

test("off: TypeScript answers and nothing is sent to the engine", async () => {
  const { f, calls } = fakeFetch(() => ({ status: 200, json: {} }));
  const r = new CalcRouter(new QuantClient(cfg(f)), "off", silent);
  const out = await r.optionsPrice([contract]);
  assert.equal(out.source, "typescript");
  assert.equal(calls.length, 0);
  assert.ok(Math.abs(out.value[0].price! - 4.7594) < 5e-5, "Hull's example");
  const eo = await r.engineOnly("garch", (c) => c.garch({ returns: [] }));
  assert.equal(eo.available, false);
});

test("primary: the engine answers with auth and correlation headers", async () => {
  const { f, calls } = fakeFetch(() => ({ status: 200, json: { results: [{ input: contract, price: 4.75942, greeks: {} }], conventions: "", provenance: { engine: "python-derivatives" } } }));
  const r = new CalcRouter(new QuantClient(cfg(f)), "primary", silent);
  const out = await r.optionsPrice([contract]);
  assert.equal(out.source, "python");
  assert.equal(out.value[0].price, 4.75942);
  const h = calls[0].init.headers as Record<string, string>;
  assert.equal(calls[0].url, "https://qe.example.test/v1/options/price");
  assert.equal(h.Authorization, "Bearer t0k3n");
  assert.ok(h["X-Request-ID"] && h["X-Client-Id"] === "tradestxpro-web");
});

test("primary: transient failures fall back to TypeScript, and the circuit opens after three", async () => {
  let t = 1_000_000;
  const { f, calls } = fakeFetch(() => ({ status: 503, json: { error: { code: "unavailable", message: "down" }, requestId: "x" } }));
  const logs: Record<string, unknown>[] = [];
  const r = new CalcRouter(new QuantClient(cfg(f)), "primary", (e) => logs.push(e), () => t);
  for (let i = 0; i < 3; i++) {
    const out = await r.optionsPrice([contract]);
    assert.equal(out.source, "typescript");
    assert.match(out.fallback!, /quant engine unavailable/);
  }
  assert.ok(logs.some((l) => l.event === "circuit_open"));
  await r.optionsPrice([contract]);
  assert.equal(calls.length, 3, "no call while the circuit is open");
  t += 61_000;
  await r.optionsPrice([contract]);
  assert.equal(calls.length, 4, "retried after the pause");
  const net = new CalcRouter(new QuantClient(cfg(fakeFetch(() => new TypeError("fetch failed")).f)), "primary", silent);
  assert.equal((await net.optionsPrice([contract])).source, "typescript");
});

test("primary: an input the engine rejects is an error, not silently recomputed", async () => {
  const { f } = fakeFetch(() => ({ status: 400, json: { error: { code: "invalid_request", message: "bad strike" }, requestId: "r1" } }));
  const r = new CalcRouter(new QuantClient(cfg(f)), "primary", silent);
  await assert.rejects(r.optionsPrice([contract]), /bad strike/);
});

test("shadow: TypeScript answers; disagreements with the engine are measured and logged", async () => {
  const g = bsGreeks({ S: 42, K: 40, T: 0.5, r: 0.1, sigma: 0.2, right: "CE" });
  const same = { results: [{ input: contract, price: bsPrice({ S: 42, K: 40, T: 0.5, r: 0.1, sigma: 0.2, right: "CE" }), greeks: { ...g } }], conventions: "", provenance: {} };
  const logs: Record<string, unknown>[] = [];
  const agree = await new CalcRouter(new QuantClient(cfg(fakeFetch(() => ({ status: 200, json: same })).f)), "shadow", (e) => logs.push(e)).optionsPrice([contract]);
  assert.equal(agree.source, "typescript");
  assert.equal(agree.shadow?.agreed, true);
  assert.equal(agree.shadow?.compared, 6);
  const off = { ...same, results: [{ ...same.results[0], price: same.results[0].price + 0.01 }] };
  const differ = await new CalcRouter(new QuantClient(cfg(fakeFetch(() => ({ status: 200, json: off })).f)), "shadow", (e) => logs.push(e)).optionsPrice([contract]);
  assert.equal(differ.shadow?.agreed, false);
  assert.ok(logs.some((l) => l.event === "shadow_mismatch"));
});

test("TypeScript implementations: options and indicators", () => {
  const o = localOption({ ...contract, sigma: undefined, premium: 4.7594 });
  assert.ok(Math.abs(o.impliedVol! - 0.2) < 1e-4);
  assert.ok(Number.isNaN(o.greeks!.vanna), "second-order Greeks need the engine");
  assert.match(localOption({ ...contract, sigma: undefined, premium: 0.5 }).error!, /sigma/);
  const close = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 4) * 3 + i * 0.1);
  const out = localIndicator("sma", { length: 5 }, { close });
  assert.equal(out.sma.length, 60);
  assert.equal(out.sma[3], null);
  assert.ok(Math.abs(out.sma[4]! - close.slice(0, 5).reduce((a, b) => a + b) / 5) < 1e-12);
  assert.throws(() => localIndicator("nope", {}, { close }), /unknown indicator/);
});

test("market-scan pattern evidence: recent forming/confirmed patterns only; unavailable when the engine is off", async () => {
  const { patternEvidence } = await import("../lib/intelligence/market-scan/patterns.ts");
  const bars = Array.from({ length: 120 }, (_, i) => ({ t: 1_767_225_600 + i * 86400, o: 100, h: 101, l: 99, c: 100, v: 1000 }));
  const det = (detectedAt: number, status: string) => ({ pattern: "double bottom", direction: "bullish", status, detectedAt, confirmationLevel: 101, invalidationLevel: 98, target: 104 });
  const reply = { result: { detections: [det(40, "confirmed"), det(110, "forming"), det(115, "invalidated"), det(118, "confirmed")], counts: {}, swings: [], method: {} }, provenance: {} };
  const { f } = fakeFetch(() => ({ status: 200, json: reply }));
  const ev = await patternEvidence(new CalcRouter(new QuantClient(cfg(f)), "shadow", silent), bars);
  assert.ok(ev.available);
  if (ev.available) {
    assert.deepEqual(ev.recent.map((r) => r.status), ["forming", "confirmed"], "old and invalidated detections are left out");
    assert.equal(ev.recent[1].date, new Date(bars[118].t * 1000).toISOString().slice(0, 10));
  }
  const off = await patternEvidence(new CalcRouter(null, "off", silent), bars);
  assert.equal(off.available, false);
  assert.equal((await patternEvidence(new CalcRouter(null, "off", silent), bars.slice(0, 30))).available, false);
});

test("TypeScript fallback matches the engine's API: select indices and the missing-data policy", () => {
  // Missing bars are dropped, the calculation continues across the gap, and the gap is null on output.
  assert.deepEqual(localIndicator("sma", { length: 2 }, { close: [1, 2, 3, null, 5, 6] } as never).sma, [null, 1.5, 2.5, null, 4, 5.5]);
  assert.equal(localIndicator("ema", { length: 2 }, { close: [1, 2, 3, null, 5, 6] } as never).ema[3], null);
  // Same refusal as the engine for prices that make returns and logs undefined (a missing value is still null).
  assert.throws(() => localIndicator("sma", { length: 2 }, { close: [100, 100, 0, 100] }), (e: QuantError) => e.status === 400 && e.message === "'close' must be positive; bar 2 is 0 (use null for a missing value)");
  assert.throws(() => localIndicator("obv", {}, { close: [1, 2, 3], volume: [5, -1, 5] }), /'volume' must be non-negative; bar 1 is -1/);
  assert.equal(localIndicator("obv", {}, { close: [1, 2, 3], volume: [5, 0, 5] }).obv.length, 3);
  // Only the indicator's required columns count: a missing volume does not drop bars for a close-only SMA.
  assert.deepEqual(localIndicator("sma", { length: 2 }, { close: [1, 2, 3, 4], volume: [1, null, 1, 1] } as never).sma, [null, 1.5, 2.5, 3.5]);
  // Selects arrive as option indices (as in the engine API) and must not silently become option 0.
  const c = Array.from({ length: 40 }, (_, i) => 100 + i);
  const s = { time: c.map((_, i) => 1_700_000_000 + i * 86400), open: c.map((x) => x - 0.5), high: c.map((x) => x + 1), low: c.map((x) => x - 1), close: c, volume: c.map(() => 1000) };
  const open = localIndicator("vwap", { source: 2 }, s as never).vwap; // "Open"
  assert.ok(Math.abs((open.at(-1) as number) - (c.at(-1)! - 0.5)) < 1e-9);
  assert.throws(() => localIndicator("vwap", { source: 99 }, s as never), /option index/);
});

test("TypeScript fallback works without closes: length comes from the supplied columns", () => {
  const r = localIndicator("donchian", { length: 3 }, { high: [5, 6, 7, 6, 8, 7], low: [3, 4, 5, 4, 6, 5] } as never);
  assert.deepEqual(r.upper, [null, null, 7, 7, 8, 8]);
  assert.deepEqual(r.lower, [null, null, 3, 4, 4, 4]);
  const v = Array.from({ length: 80 }, (_, i) => 1000 + i * 7);
  assert.equal(localIndicator("pvo", {}, { volume: v } as never).pvo.length, 80);
});

test("TypeScript fallback rejects a missing required column, as the engine does (no fabricated highs or lows)", () => {
  assert.throws(() => localIndicator("atr", { length: 3 }, { close: [100, 101, 102, 103, 104, 105, 106, 107] } as never), /needs the 'high' column/);
  assert.throws(() => localIndicator("obv", {}, { close: [1, 2, 3, 4] } as never), /needs the 'volume' column/);
});

test("TypeScript fallback follows the engine's implied-volatility rules, and shadow mode flags one-sided results", async () => {
  // Premium equal to the discounted intrinsic value: no time value, so no implied volatility (engine: None).
  const intrinsic = { underlying: 100, strike: 90, days: 30, r: 0, q: 0, right: "CE" as const, premium: 10 };
  const loc = localOption(intrinsic);
  assert.equal(loc.impliedVol, null);
  assert.ok(loc.error, "no sigma and no implied volatility: an error, not Greeks");
  // A normal premium still solves.
  assert.ok(Number.isFinite(localOption({ ...intrinsic, premium: 11 }).impliedVol as number));
  // The engine priced a contract that TypeScript could not (or vice versa): a disagreement, not agreement.
  const engine = { results: [{ input: intrinsic, impliedVol: 0.05, sigma: 0.05, price: 10, greeks: { delta: 1, gamma: 0, theta: 0, vega: 0, rho: 0 } }], conventions: "", provenance: {} };
  const logs: Record<string, unknown>[] = [];
  const r = await new CalcRouter(new QuantClient(cfg(fakeFetch(() => ({ status: 200, json: engine })).f)), "shadow", (e) => logs.push(e)).optionsPrice([intrinsic]);
  assert.equal(r.shadow?.agreed, false);
  assert.ok(logs.some((l) => l.event === "shadow_mismatch"));
});

test("TypeScript fallback: implied volatility over the engine's whole interval, and a benchmark is required where the engine requires one", () => {
  const base = { underlying: 100, strike: 100, days: 365, r: 0, q: 0, right: "CE" as const };
  const at = (sigma: number) => bsPrice({ S: 100, K: 100, T: 1, r: 0, q: 0, sigma, right: "CE" });
  for (const sigma of [6, 0.00001, 0.2]) {
    const iv = localOption({ ...base, premium: at(sigma) }).impliedVol as number;
    assert.ok(Math.abs(iv - sigma) < 1e-9 * Math.max(1, sigma), `IV ${sigma}: got ${iv}`);
  }
  assert.throws(() => localIndicator("beta", { length: 3 }, { close: [100, 101, 99, 103, 105, 100, 108, 109] } as never), /needs the 'benchmark' column/);
});

test("shadow mode compares implied-volatility values, not just their presence", async () => {
  const c = { underlying: 100, strike: 100, days: 365, r: 0, q: 0, right: "CE" as const, sigma: 0.2, premium: bsPrice({ S: 100, K: 100, T: 1, r: 0, q: 0, sigma: 0.2, right: "CE" }) };
  const loc = localOption(c);
  const run = (iv: number) => new CalcRouter(new QuantClient(cfg(fakeFetch(() => ({ status: 200, json: { results: [{ ...loc, impliedVol: iv }], conventions: "", provenance: {} } })).f)), "shadow", silent).optionsPrice([c]);
  assert.equal((await run(loc.impliedVol as number)).shadow?.agreed, true);
  const bad = await run(0.9);
  assert.equal(bad.shadow?.agreed, false);
  assert.equal(bad.shadow?.compared, 7, "six price/Greek values plus the implied volatility");
});

test("plain HTTP is allowed only for this machine's exact hostname", () => {
  const ok = (url: string) => quantConfigFromEnv({ QUANT_ENGINE_URL: url, QUANT_ENGINE_TOKEN: "t" }) !== null;
  for (const u of ["https://qe.example.com", "http://localhost:8765", "http://127.0.0.1:8080/", "http://[::1]:8765"]) assert.ok(ok(u), u);
  for (const u of ["http://localhost.example.com", "http://127.0.0.1.example.com", "http://localhost@evil.example", "http://qe.example.com", "ftp://localhost", "not a url"]) assert.ok(!ok(u), u);
});

test("futures analytics panel: nothing when off, a reason without prices, engine values when on, never slow", async () => {
  const { futuresAnalytics, daysToExpiry } = await import("../lib/quant/futures.ts");
  const now = new Date("2026-12-03T05:00:00Z");
  const legs = [{ price: 24210, expiry: "2027-01-28", oi: 3e6 }, { price: 24080, expiry: "2026-12-29", oi: 1e7 }, { price: 1, expiry: "2026-11-27", oi: 1 }];
  assert.ok(Math.abs(daysToExpiry("2026-12-29", now) - 26.2083) < 1e-3);
  assert.equal(await futuresAnalytics(new CalcRouter(null, "off", silent), 24000, legs, now), null);
  const engine = (json: unknown, delay = 0) => new CalcRouter(new QuantClient(cfg((async (url: string, init: RequestInit) => {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch)), "shadow", silent);
  const sent: { near: { price: number }; next: { price: number } | null; far: unknown }[] = [];
  const r = await futuresAnalytics(engine({ result: { basis: 80, state: "contango" }, provenance: {} }), 24000, legs, now);
  assert.ok(r && r.available && r.value.basis === 80 && r.contracts === 2);
  // Expired contracts are skipped and the nearest live expiry is the near leg.
  assert.equal(sent[0].near.price, 24080);
  assert.equal(sent[0].next!.price, 24210);
  assert.equal(sent[0].far, null);
  const noPrices = await futuresAnalytics(engine({}), null, legs, now);
  assert.ok(noPrices && !noPrices.available && /broker/.test(noPrices.reason));
  const slow = await futuresAnalytics(engine({ result: {} }, 300), 24000, legs, now, 50);
  assert.ok(slow && !slow.available && /starting up/.test(slow.reason));
});

test("advanced Greeks on contract ideas: engine-only, per lot, skipped when off or slow", async () => {
  const { attachAdvancedGreeks } = await import("../lib/agent/advanced-greeks.ts");
  const now = new Date("2026-12-03T05:00:00Z");
  const idea = (o: Record<string, unknown> = {}) => ({ symbol: "NIFTY", right: "CE", strike: 24100, expiry: "2026-12-29", lotSize: 75, spot: 24000, ivPct: 14, ...o }) as never as import("../lib/agent/opportunities.ts").ContractIdea;
  const g = { delta: 0.5, gamma: 0.0006, theta: -12, vega: 17, rho: 3.6, vanna: 0.002, volga: 0.007, charm: -0.004, speed: 4e-8, zomma: -4e-5, color: 2e-5, veta: -0.7 };
  let body: { contracts: { sigma: number; underlying: number }[] } | null = null;
  const engine = (delay = 0) => new CalcRouter(new QuantClient(cfg((async (_u: string, init: RequestInit) => {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    body = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ results: [{ input: {}, greeks: g }], conventions: "", provenance: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch)), "shadow", silent);

  const off = [idea()];
  assert.equal(await attachAdvancedGreeks(off, new CalcRouter(null, "off", silent), now), 0);
  assert.equal(off[0].advancedGreeks, undefined);

  const on = [idea(), idea({ ivPct: null })]; // the second has no IV: not sent
  assert.equal(await attachAdvancedGreeks(on, engine(), now), 1);
  assert.equal(body!.contracts.length, 1);
  assert.equal(body!.contracts[0].sigma, 0.14);
  assert.equal(on[0].advancedGreeks!.per, "per lot of 75");
  assert.ok(Math.abs(on[0].advancedGreeks!.vanna - 0.15) < 1e-12);
  assert.ok(Math.abs(on[0].advancedGreeks!.veta - -52.5) < 1e-12);
  assert.equal(on[1].advancedGreeks, undefined);

  const slow = [idea()];
  assert.equal(await attachAdvancedGreeks(slow, engine(300), now, 50), 0);
  assert.equal(slow[0].advancedGreeks, undefined);
});
