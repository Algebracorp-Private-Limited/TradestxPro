/**
 * Contract test: the typed TypeScript client and the calculation router against a RUNNING quant engine.
 * Runs the router in shadow mode (TypeScript answers, the engine is compared) over option contracts and
 * indicators, and fails if any call errors or any comparison exceeds the shadow tolerance.
 *   QUANT_ENGINE_URL=http://localhost:8080 QUANT_ENGINE_TOKEN=… node --experimental-strip-types scripts/quant/contract-test.ts
 * Run in CI by the quant-engine workflow against the engine it just built.
 */
import { QuantClient, quantConfigFromEnv } from "../../lib/quant/client.ts";
import { CalcRouter, SHADOW_TOL } from "../../lib/quant/router.ts";
import type { OptionContract } from "../../lib/quant/types.gen.ts";
import { equityQuantEvidence } from "../../lib/intelligence/equity/quant-evidence.ts";
import { strategyEngineRisk } from "../../lib/intelligence/strategy/engine-risk.ts";
import { bsGreeks, bsPrice } from "../../lib/options/bs.ts";
import { RISK_FREE_RATE, yearsToExpiryAt } from "../../lib/options/conventions.ts";

const cfg = quantConfigFromEnv(process.env);
if (!cfg) {
  console.error("Set QUANT_ENGINE_URL and QUANT_ENGINE_TOKEN");
  process.exit(2);
}
const client = new QuantClient(cfg);
const problems: string[] = [];
const router = new CalcRouter(client, "shadow", (e) => problems.push(JSON.stringify(e)));

const ready = await client.readiness();
console.log(`engine ${ready.engine} ${ready.engineVersion}: ${ready.status}, ${ready.indicators} indicators`);

// Options: BSM and Black-76, calls and puts, with sigma and with a premium (implied volatility).
let compared = 0, worst = 0;
for (const model of ["bsm", "black76"] as const) {
  const contracts: OptionContract[] = [];
  for (const m of [0.8, 0.95, 1, 1.05, 1.2]) for (const days of [3, 30, 180]) for (const right of ["CE", "PE"] as const) {
    contracts.push({ model, underlying: 24000, strike: 24000 * m, days, r: 0.065, q: model === "bsm" ? 0.012 : 0, right, sigma: 0.18 });
  }
  const priced = await router.optionsPrice(contracts);
  if (!priced.shadow) problems.push(`options ${model}: no shadow comparison (engine call failed)`);
  else ({ compared, worst } = { compared: compared + priced.shadow.compared, worst: Math.max(worst, priced.shadow.maxDiff) });
  // Implied volatility from the prices just computed.
  const withPremium = priced.value.filter((x) => x.price && x.price > 1).map((x) => ({ ...(x.input as OptionContract), sigma: undefined, premium: x.price! }));
  const iv = await router.optionsPrice(withPremium);
  if (!iv.shadow) problems.push(`implied volatility ${model}: no shadow comparison`);
  else ({ compared, worst } = { compared: compared + iv.shadow.compared, worst: Math.max(worst, iv.shadow.maxDiff) });
}
console.log(`options: ${compared} values compared, worst scaled difference ${worst.toExponential(1)} (tolerance ${SHADOW_TOL})`);

// Indicators on a deterministic series.
let x = 7, p = 24000;
const rnd = () => (x = (x * 9301 + 49297) % 233280) / 233280;
const n = 400, t0 = 1_767_225_600;
const bars = Array.from({ length: n }, (_, i) => {
  const o = p;
  p *= 1 + (rnd() - 0.5) * 0.02;
  return { time: t0 + i * 86400, open: o, high: Math.max(o, p) * (1 + rnd() * 0.01), low: Math.min(o, p) * (1 - rnd() * 0.01), close: p, volume: 1e5 + rnd() * 1e5 };
});
const series = { time: bars.map((b) => b.time), open: bars.map((b) => b.open), high: bars.map((b) => b.high), low: bars.map((b) => b.low), close: bars.map((b) => b.close), volume: bars.map((b) => b.volume) };
const ids = ["sma", "ema", "rsi", "atr", "macd", "bb", "stoch", "adx", "supertrend", "vwap", "obv", "cci", "mfi", "ichimoku", "psar"];
let iCompared = 0, iWorst = 0;
for (const id of ids) {
  const r = await router.indicator(id, {}, series);
  if (!r.shadow) problems.push(`indicator ${id}: no shadow comparison`);
  else {
    iCompared += r.shadow.compared;
    iWorst = Math.max(iWorst, r.shadow.maxDiff);
  }
}
// Non-default parameters (the engine has no select parameters) and missing bars (dropped, then null on output).
const gappy = { ...series, close: series.close.map((v, i) => (i % 37 === 5 ? null : v)), volume: series.volume.map((v, i) => (i % 53 === 7 ? null : v)) };
const cases: [string, Record<string, number>, Partial<typeof series> | typeof gappy][] = [
  ["vwap", { mult1: 1.5, mult2: 2.5, mult3: 4 }, series], ["stoch", { k: 21, smooth: 5, d: 4 }, series], ["bb", { length: 30, mult: 2.5 }, series],
  ["donchian", {}, { high: series.high, low: series.low }], ["pvo", {}, { volume: series.volume }],
  ["beta", {}, { ...series, benchmark: series.close.map((v, i) => v * (1 + Math.sin(i / 5) * 0.01)) } as Partial<typeof series>],
  ["sma", {}, gappy], ["ema", {}, gappy], ["rsi", {}, gappy], ["obv", {}, gappy], ["macd", {}, gappy],
];
for (const [id, params, data] of cases) {
  const r = await router.indicator(id, params, data as typeof series);
  if (!r.shadow) problems.push(`indicator ${id} ${JSON.stringify(params)}: no shadow comparison`);
  else {
    iCompared += r.shadow.compared;
    iWorst = Math.max(iWorst, r.shadow.maxDiff);
  }
}
if (!(iWorst <= SHADOW_TOL)) problems.push(`indicators: worst relative difference ${iWorst} exceeds ${SHADOW_TOL}`);
console.log(`indicators: ${ids.length} indicators with defaults plus ${cases.length} cases with non-default parameters or missing bars, ${iCompared} values compared, worst relative difference ${iWorst.toExponential(1)}`);

// Engine-only analytics answer through the router.
const garch = await router.engineOnly("garch", (c) => c.garch({ returns: bars.slice(1).map((b, i) => b.close / bars[i].close - 1) }));
if (!garch.available) problems.push(`garch: ${garch.reason}`);
// Statistics endpoints: every typed request is accepted and answers with provenance.
const rets = bars.slice(1).map((b, i) => Math.log(b.close / bars[i].close));
const closes = bars.map((b) => b.close);
const statCalls: [string, () => Promise<{ provenance: Record<string, unknown> }>][] = [
  ["stationarity", () => client.stationarity({ values: closes })],
  ["autocorrelation", () => client.autocorrelation({ values: rets, nlags: 10 })],
  ["arima", () => client.arima({ values: rets, holdout: 30, horizon: 5 })],
  ["regression", () => client.regression({ y: rets.slice(1), x: { lag: rets.slice(0, -1) }, covariance: "HAC" })],
  ["volatility models", () => client.volatilityModels({ returns: rets, models: ["garch"], holdout: 50 })],
  ["statistical regime", () => client.statisticalRegime({ returns: rets })],
];
for (const [name, call] of statCalls) {
  try {
    const r = await call();
    if (r.provenance?.engine !== "python-statistics") problems.push(`${name}: missing statistics provenance`);
  } catch (e) {
    problems.push(`${name}: ${(e as Error).message}`);
  }
}
console.log(`statistics: ${statCalls.length} endpoints answered through the typed client`);

// Package 6 integrations against the real engine: Equity AI evidence and Strategy AI engine risk.
const eqBars = bars.map((b, i) => ({ t: 1_700_000_000 + i * 86_400, o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume ?? 0 }));
const eq = await equityQuantEvidence(router, "TEST:CONTRACT", eqBars, eqBars, 15_000);
for (const k of ["patterns", "trend", "volatility", "risk"] as const) if (!eq[k].available) problems.push(`equity evidence ${k}: ${(eq[k] as { reason: string }).reason}`);
const now = new Date("2026-12-01T04:00:00Z");
const legs = [{ side: "BUY" as const, right: "CE" as const, strike: 22000, expiry: "2026-12-24", ratio: 1, iv: 0.14 }, { side: "SELL" as const, right: "CE" as const, strike: 22300, expiry: "2026-12-24", ratio: 1, iv: 0.13 }];
const risk = await strategyEngineRisk(router, { legs, underlying: "NIFTY", spot: 22050, lotSize: 75, now, budgetMs: 15_000 });
if (!risk.available) problems.push(`strategy engine risk: ${risk.reason}`);
else {
  const T = yearsToExpiryAt("2026-12-24", now), sgn = (l: (typeof legs)[number]) => (l.side === "BUY" ? 75 : -75);
  const tsDelta = legs.reduce((a, l) => a + sgn(l) * bsGreeks({ S: 22050, K: l.strike, T, r: RISK_FREE_RATE, sigma: l.iv, right: "CE" }).delta, 0);
  const val = (S: number) => legs.reduce((a, l) => a + sgn(l) * bsPrice({ S, K: l.strike, T, r: RISK_FREE_RATE, q: 0, sigma: l.iv, right: "CE" }), 0);
  const up = risk.scenarios.find((s) => s.spotShockPct === 2 && s.daysForward === 0 && s.volShock === 0);
  if (Math.abs(risk.greeks.delta - tsDelta) > 1e-6) problems.push(`strategy delta: engine ${risk.greeks.delta} vs TypeScript ${tsDelta}`);
  if (!up || Math.abs(up.pnl - (val(22050 * 1.02) - val(22050))) > 1e-4) problems.push(`strategy +2% repricing: engine ${up?.pnl} vs TypeScript ${val(22050 * 1.02) - val(22050)}`);
}
console.log(`integrations: equity evidence ${["patterns", "trend", "volatility", "risk"].filter((k) => eq[k as "trend"].available).length}/4, strategy risk ${risk.available ? "agrees with TypeScript" : "unavailable"}`);

if (problems.length) {
  console.error(`contract test FAILED:\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("contract test: client, router and engine agree");
