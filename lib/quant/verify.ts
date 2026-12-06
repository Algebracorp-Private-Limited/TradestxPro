// End-to-end verification of a deployed quant engine from the application server (4.1A.2.4 / 4.1A.2.5).
//
// Runs every /v1 endpoint the engine publishes with the app's real configuration (QUANT_ENGINE_URL and
// QUANT_ENGINE_TOKEN stay server-side), checks status, response shape and, where an independent
// reference exists, the numbers; then the refusals (no token, wrong token, malformed, unknown, oversized)
// and the app's own resilience (client timeout, TypeScript fallback, circuit breaker).
//
// Inputs are fixed synthetic series and textbook option cases: this verifies calculation and
// connectivity, not market data. Each result records latency, the engine revision and request id.

import { bsPrice } from "../options/bs.ts";
import { CalcRouter, compareOptions, compareSeries, localIndicator, localOption } from "./router.ts";
import { lastEngineRevision, QuantClient, QuantError, type QuantConfig } from "./client.ts";
import type { Series } from "./types.gen.ts";

export type Check = { id: string; endpoint: string; pass: boolean; httpStatus: number | null; ms: number; detail: string; revision: string | null };
export type VerifyReport = { startedAt: string; finishedAt: string; baseHost: string; passed: number; failed: number; checks: Check[]; note: string };

/** Deterministic OHLCV (seeded LCG), labelled synthetic. */
export function syntheticSeries(n = 400, seed = 7): Series {
  let s = seed >>> 0;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const close: number[] = [], open: number[] = [], high: number[] = [], low: number[] = [], volume: number[] = [], time: number[] = [];
  let c = 1000;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = o * Math.exp((rnd() - 0.495) * 0.03);
    open.push(o); close.push(c);
    high.push(Math.max(o, c) * (1 + rnd() * 0.01)); low.push(Math.min(o, c) * (1 - rnd() * 0.01));
    volume.push(Math.round(10_000 + rnd() * 990_000)); time.push(1_704_067_200 + i * 86_400);
  }
  return { time, open, high, low, close, volume };
}

const HULL_CALL = 10.450583572185565; // S = K = 100, T = 1 y, r = 5%, q = 0, σ = 20% (Black-Scholes closed form)

export async function verifyEngine(cfg: QuantConfig, opts: { now?: () => number } = {}): Promise<VerifyReport> {
  const now = opts.now ?? Date.now;
  const startedAt = new Date(now()).toISOString();
  const client = new QuantClient(cfg);
  const checks: Check[] = [];
  const data = syntheticSeries();

  async function check(id: string, endpoint: string, run: () => Promise<{ pass: boolean; detail: string; httpStatus?: number }>) {
    const t0 = performance.now();
    try {
      const r = await run();
      checks.push({ id, endpoint, pass: r.pass, httpStatus: r.httpStatus ?? 200, ms: Math.round(performance.now() - t0), detail: r.detail, revision: lastEngineRevision() });
    } catch (e) {
      const q = e instanceof QuantError ? e : null;
      checks.push({ id, endpoint, pass: false, httpStatus: q?.status ?? null, ms: Math.round(performance.now() - t0), detail: `unexpected error: ${q ? `${q.code}: ${q.message}` : (e as Error).message}`, revision: lastEngineRevision() });
    }
  }
  /** A request that must be refused with `status`. */
  async function refused(id: string, endpoint: string, status: number, run: () => Promise<unknown>) {
    await check(id, endpoint, async () => {
      try {
        await run();
        return { pass: false, detail: `accepted; expected HTTP ${status}` };
      } catch (e) {
        const q = e instanceof QuantError ? e : null;
        return { pass: q?.status === status, httpStatus: q?.status, detail: q ? `refused: ${q.status} ${q.code}` : (e as Error).message };
      }
    });
  }

  await check("health", "GET /v1/health", async () => {
    const r = await client.health();
    return { pass: r.status === "ok", detail: `status ${r.status}` };
  });
  let limits: Record<string, number> = {};
  await check("readiness", "GET /v1/readiness", async () => {
    const r = await client.readiness();
    limits = r.limits;
    const d = r.deployment;
    return { pass: r.status === "ready", detail: `${r.status}; ${r.engine} ${r.engineVersion}; ${r.indicators} indicators; python ${r.libraries.python}, numpy ${r.libraries.numpy}, scipy ${r.libraries.scipy}, ta-lib ${r.libraries["ta-lib"]}; revision ${d?.revision ?? "not reported"}, commit ${d?.commit?.slice(0, 7) ?? "not reported"}` };
  });
  await check("registry", "GET /v1/indicators", async () => {
    const r = await client.indicators();
    return { pass: r.count > 0 && r.indicators.length === r.count, detail: `${r.count} indicators; validation ${Object.entries(r.byValidation).map(([k, v]) => `${k} ${v}`).join(", ")}` };
  });
  await check("indicator-single", "POST /v1/indicators/calculate", async () => {
    const r = await client.calculate({ indicator: "rsi", data });
    const d = compareSeries(localIndicator("rsi", {}, data), r.outputs as Record<string, (number | null)[]>);
    return { pass: d.maxDiff <= 1e-6, detail: `RSI vs app TypeScript: ${d.compared} values, max scaled difference ${d.maxDiff.toExponential(2)}; provenance ${r.provenance.engine} ${r.provenance.engineVersion}` };
  });
  await check("indicator-multi", "POST /v1/indicators/calculate (multi-output)", async () => {
    const r = await client.calculate({ indicator: "macd", data });
    const d = compareSeries(localIndicator("macd", {}, data), r.outputs as Record<string, (number | null)[]>);
    return { pass: d.maxDiff <= 1e-6, detail: `MACD (${Object.keys(r.outputs).join(", ")}) vs app TypeScript: max scaled difference ${d.maxDiff.toExponential(2)}` };
  });
  await check("indicator-batch", "POST /v1/indicators/batch", async () => {
    const ids = ["sma", "ema", "atr", "adx", "bb", "supertrend"];
    const r = await client.batch({ data, items: ids.map((id) => ({ key: id, indicator: id })) });
    let worst = 0;
    for (const x of r.results) if (x.ok && x.result) worst = Math.max(worst, compareSeries(localIndicator(x.key, {}, data), x.result.outputs as Record<string, (number | null)[]>).maxDiff);
    return { pass: r.succeeded === ids.length && worst <= 1e-6, detail: `${r.succeeded}/${ids.length} succeeded; max scaled difference vs app TypeScript ${worst.toExponential(2)}` };
  });
  await check("candlestick", "POST /v1/patterns/candlestick", async () => {
    const r = await client.candlestick({ data });
    return { pass: typeof r.result === "object" && !!r.provenance, detail: `keys: ${Object.keys(r.result).slice(0, 6).join(", ")}` };
  });
  await check("chart-patterns", "POST /v1/patterns/chart", async () => {
    const r = await client.chartPatterns({ data });
    return { pass: Array.isArray(r.result.detections), detail: `${r.result.detections.length} detections; ${r.result.swings.length} swings` };
  });
  await check("options-price", "POST /v1/options/price", async () => {
    const contracts = [
      { underlying: 100, strike: 100, days: 365, r: 0.05, q: 0, right: "CE" as const, sigma: 0.2 },
      { underlying: 22000, strike: 23500, days: 3, r: 0.065, q: 0, right: "CE" as const, sigma: 0.14 },
      { underlying: 22000, strike: 20000, days: 3, r: 0.065, q: 0, right: "PE" as const, sigma: 0.18 },
    ];
    const r = await client.optionsPrice({ contracts });
    const hull = Math.abs((r.results[0].price ?? NaN) - HULL_CALL);
    const d = compareOptions(contracts.map(localOption), r.results);
    const second = r.results[0].greeks;
    const hasSecond = !!second && ["vanna", "volga", "charm", "speed", "zomma", "color", "veta"].every((k) => Number.isFinite((second as Record<string, number>)[k]));
    return { pass: hull < 1e-9 && d.maxDiff <= 1e-6 && hasSecond, detail: `textbook call |Δ| ${hull.toExponential(2)}; price and first-order Greeks vs app TypeScript (incl. near-expiry deep OTM) max scaled difference ${d.maxDiff.toExponential(2)}; second-order Greeks ${hasSecond ? "present" : "MISSING"}` };
  });
  await check("implied-vol", "POST /v1/options/price (implied volatility)", async () => {
    const premium = bsPrice({ S: 22000, K: 22200, T: 14 / 365, r: 0.065, q: 0, sigma: 0.137, right: "CE" });
    const r = await client.optionsPrice({ contracts: [{ underlying: 22000, strike: 22200, days: 14, r: 0.065, q: 0, right: "CE", premium }] });
    const iv = r.results[0].impliedVol ?? NaN;
    return { pass: Math.abs(iv - 0.137) < 1e-6, detail: `recovered σ ${iv.toFixed(8)} from a 13.7% premium` };
  });
  await check("payoff", "POST /v1/options/payoff", async () => {
    const r = await client.payoff({ legs: [{ kind: "CE", qty: 1, entry: 100, strike: 22000, sigma: 0.15 }], spot: 22000, days: 20, points: 101 });
    const res = r.result as { maxLoss?: number; breakevens?: number[] };
    const be = res.breakevens?.[0] ?? NaN;
    return { pass: Math.abs((res.maxLoss ?? NaN) + 100) < 1e-6 && Math.abs(be - 22100) < 1, detail: `long call: max loss ${res.maxLoss}, breakeven ${be.toFixed(2)} (expected −100, 22100)` };
  });
  await check("surface", "POST /v1/options/surface", async () => {
    const rows = [21000, 21500, 22000, 22500, 23000].map((k) => ({ strike: k, call: bsPrice({ S: 22000, K: k, T: 30 / 365, r: 0.065, q: 0, sigma: 0.15, right: "CE" }), put: bsPrice({ S: 22000, K: k, T: 30 / 365, r: 0.065, q: 0, sigma: 0.15, right: "PE" }) }));
    const r = await client.surface({ spot: 22000, r: 0.065, expiries: [{ days: 30, rows }] });
    const smiles = (r.result as { smiles: Record<string, unknown>[] }).smiles;
    return { pass: smiles.length === 1 && !("error" in smiles[0]), detail: `${smiles.length} smile; keys ${Object.keys(smiles[0] ?? {}).slice(0, 6).join(", ")}` };
  });
  await check("futures", "POST /v1/futures/analytics", async () => {
    const r = await client.futures({ spot: 22000, near: { price: 22100, days: 20, oi: 1_000_000 }, next: { price: 22250, days: 48, oi: 500_000 }, r: 0.065, q: 0 });
    const f = r.result as Record<string, number | string>;
    const fair = 22000 * Math.exp(0.065 * 20 / 365);
    const ok = f.basis === 100 && Math.abs((f.fairValue as number) - fair) < 1e-6 && f.state === "contango" && Math.abs((f.rolloverPct as number) - 100 / 3) < 1e-9;
    return { pass: ok, detail: `basis ${f.basis}, fair value ${(f.fairValue as number).toFixed(4)} (expected ${fair.toFixed(4)}), ${f.state}, rollover ${(f.rolloverPct as number).toFixed(2)}%` };
  });
  const rets = (() => {
    const c = data.close as number[];
    return c.slice(1).map((x, i) => Math.log(x / c[i]));
  })();
  await check("garch", "POST /v1/volatility/garch", async () => {
    const r = await client.garch({ returns: rets, horizon: 5 });
    const g = r.result as { converged?: boolean; persistence?: number; forecastVolAnnualPct?: number[] };
    return { pass: g.converged === true && (g.persistence ?? 2) < 1, detail: `converged ${g.converged}, persistence ${g.persistence?.toFixed(4)}` };
  });
  await check("stationarity", "POST /v1/stats/stationarity", async () => {
    const r = await client.stationarity({ values: rets });
    const st = r.result as { conclusion?: string; tests?: { adf?: { statistic: number } } };
    return { pass: typeof st.tests?.adf?.statistic === "number" && typeof st.conclusion === "string", detail: `returns: ${st.conclusion} (ADF ${st.tests?.adf?.statistic?.toFixed(2)})` };
  });
  await check("volatility-models", "POST /v1/volatility/models", async () => {
    const r = await client.volatilityModels({ returns: rets, models: ["garch", "gjr"], holdout: Math.min(100, Math.floor(rets.length / 4)) });
    const v = r.result as { models: Record<string, { converged: boolean }>; comparison: { conclusion: string } };
    const ok = Object.values(v.models).every((m) => m.converged) && typeof v.comparison.conclusion === "string";
    return { pass: ok, detail: v.comparison.conclusion };
  });
  await check("regime-statistical", "POST /v1/regime/statistical", async () => {
    const r = await client.statisticalRegime({ returns: rets, asOf: "verify" });
    const g = r.result as { modelVersion?: string; volatilityRegime?: { level: string }; missingInputs?: string[] };
    return { pass: typeof g.modelVersion === "string" && Array.isArray(g.missingInputs), detail: `${g.modelVersion}; volatility ${g.volatilityRegime?.level}; missing: ${g.missingInputs?.join(", ") || "none"}` };
  });
  await check("var-es", "POST /v1/risk/var", async () => {
    const r = await client.valueAtRisk({ returns: rets, confidence: 0.99 });
    const v = r.result as { parametricNormal: { var: number; es: number }; historical: { var: number; es: number } };
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1));
    const ref = 2.3263478740408408 * sd - mean;
    const rel = Math.abs(v.parametricNormal.var - ref) / ref;
    return { pass: rel < 0.01 && v.historical.es >= v.historical.var, detail: `normal VaR99 ${v.parametricNormal.var.toFixed(5)} vs z·σ − μ ${ref.toFixed(5)} (rel. ${rel.toExponential(2)}); ES ≥ VaR ${v.historical.es >= v.historical.var}` };
  });

  // ---- refusals
  const anon = new QuantClient({ ...cfg, token: "" });
  const wrong = new QuantClient({ ...cfg, token: "not-the-token" });
  await refused("auth-missing", "GET /v1/readiness without a token", 401, () => anon.readiness());
  await refused("auth-wrong", "POST /v1/indicators/calculate with a wrong token", 401, () => wrong.calculate({ indicator: "sma", data }));
  await refused("malformed", "POST /v1/options/price with an invalid contract", 422, () => client.request("POST", "/v1/options/price", { contracts: [{ underlying: -1, strike: 0, right: "XX" }] }));
  await refused("unknown-indicator", "POST /v1/indicators/calculate unknown id", 404, () => client.calculate({ indicator: "no-such-indicator", data }));
  const maxLen = limits.maxSeriesLen ?? 20_000;
  await refused("oversized", `POST /v1/indicators/calculate with ${maxLen + 1} bars`, 413, () => client.calculate({ indicator: "sma", data: { close: Array.from({ length: maxLen + 1 }, (_, i) => 100 + (i % 7)) } }));

  // ---- the app's resilience (no engine change: a client with a 1 ms budget). The request is held back 50 ms before
  // it reaches the engine, so the budget always runs out first: a fast local engine cannot answer within 1 ms and
  // turn the timeout and circuit checks into a race.
  const base = cfg.fetch ?? fetch;
  const delayed: typeof fetch = (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const signal = init?.signal;
      const t = setTimeout(() => { base(input, init).then(resolve, reject); }, 50);
      signal?.addEventListener("abort", () => { clearTimeout(t); reject(signal.reason); }, { once: true });
    });
  const slow: QuantConfig = { ...cfg, timeoutMs: 1, fetch: delayed };
  await check("client-timeout", "app client: 1 ms budget", async () => {
    try {
      await new QuantClient(slow).calculate({ indicator: "sma", data });
      return { pass: false, detail: "answered within 1 ms (cannot test the timeout path)" };
    } catch (e) {
      const q = e instanceof QuantError ? e : null;
      return { pass: q?.code === "timeout", httpStatus: q?.status, detail: `client gave up: ${q?.code}` };
    }
  });
  await check("fallback-and-circuit", "app router: primary mode, engine timing out", async () => {
    const events: string[] = [];
    const r = new CalcRouter(new QuantClient(slow), "primary", (e) => events.push(String(e.event)), now);
    const contract = { underlying: 100, strike: 100, days: 365, r: 0.05, q: 0, right: "CE" as const, sigma: 0.2 };
    const first = await r.optionsPrice([contract]);
    for (let i = 0; i < 2; i++) await r.optionsPrice([contract]);
    const open = !r.engineAvailable;
    const ok = first.source === "typescript" && !!first.fallback && Math.abs((first.value[0].price ?? NaN) - HULL_CALL) < 1e-9 && open && events.includes("circuit_open");
    return { pass: ok, detail: `fell back to TypeScript (${first.source}, price ${first.value[0].price?.toFixed(6)}); circuit ${open ? "opened after 3 failures" : "did NOT open"}` };
  });

  const passed = checks.filter((c) => c.pass).length;
  let baseHost = "";
  try {
    baseHost = new URL(cfg.baseUrl).host;
  } catch { /* reported as empty */ }
  return { startedAt, finishedAt: new Date(now()).toISOString(), baseHost, passed, failed: checks.length - passed, checks, note: "Synthetic and textbook inputs: verifies calculations, authentication and connectivity, not market data." };
}
