// Readiness checks for the analytics engines (4.1A.1.6): measured, not static.
// - Quant engine: probed live when configured (readiness, latency, version, and that it refuses
//   requests without the token).
// - Validation: the CI-generated summaries committed with this deployment (indicators cross-engine,
//   derivatives against QuantLib / the app's TypeScript / arch).
import indicatorValidation from "../services/quant-engine/app/indicators/validation.json" with { type: "json" };
import derivativesValidation from "../services/quant-engine/app/derivatives/validation.json" with { type: "json" };
import indicatorContractSummary from "../docs/project/xchart-indicator-contract.json" with { type: "json" };
import quantOpenApi from "../docs/project/quant-engine-openapi.json" with { type: "json" };
import { QuantClient, QuantError, quantConfigFromEnv, type EngineReadiness } from "./quant/client.ts";
import { policyFromEnv, quantMode } from "./quant/router.ts";
import { calcCache, type CacheStats } from "./quant/cache.ts";

type Status = "operational" | "degraded" | "unavailable" | "not-configured" | "blocked";
export type AnalyticsCheck = { id: string; group: "Analytics engines"; name: string; status: Status; detail: string; lastVerified: string | null; freshness: string | null; action: string | null };
type Env = Record<string, string | undefined>;

type IndicatorSummary = { indicators: Record<string, { status: string; nonDefaultParams?: string | null; missingPolicy?: string | null; talib?: string | null }>; datasets: string[] };
type Pass = { pass?: boolean };
type DerivSummary = { cases: number; allPass: boolean; firstOrder: Record<string, Pass>; secondOrder: Record<string, Pass>; impliedVol: Record<string, unknown>; typescript: Record<string, Pass>; garch: Pass[]; smile: Pass };

const count = (xs: (string | null | undefined)[]) => xs.reduce<Record<string, number>>((a, x) => ((a[x ?? "—"] = (a[x ?? "—"] ?? 0) + 1), a), {});

export function validationChecks(ind: IndicatorSummary = indicatorValidation as IndicatorSummary, der: DerivSummary = derivativesValidation as unknown as DerivSummary): AnalyticsCheck[] {
  const rows = Object.values(ind.indicators);
  const st = count(rows.map((r) => r.status)), nd = count(rows.map((r) => r.nonDefaultParams)), tl = count(rows.map((r) => r.talib).filter(Boolean));
  const allMatch = rows.length > 0 && (st.match ?? 0) === rows.length && (nd.match ?? 0) === rows.length;
  const passes = (o: Record<string, Pass>) => Object.values(o).filter((x) => x.pass).length;
  const total = (o: Record<string, Pass>) => Object.values(o).length;
  return [
    {
      id: "indicator-validation", group: "Analytics engines", name: "Indicator cross-engine validation (TypeScript vs Python, CI)",
      status: allMatch ? "operational" : "degraded",
      detail: `${st.match ?? 0} of ${rows.length} indicators match on complete data across ${ind.datasets.length} datasets; ${nd.match ?? 0} also with non-default parameters. TA-Lib reference: ${Object.entries(tl).map(([k, v]) => `${v} ${k}`).join(", ")} (differences are documented conventions). Missing-data rows are a policy comparison: incomplete bars are dropped before any indicator (lib/ta/clean.ts).`,
      lastVerified: null, freshness: "CI summary committed with this deployment",
      action: allMatch ? null : "Open FINANCIAL_VALIDATION_REPORT.md and fix the mismatching indicators before relying on them.",
    },
    {
      id: "derivatives-validation", group: "Analytics engines", name: "Derivatives validation (QuantLib, app TypeScript, arch; CI)",
      status: der.allPass ? "operational" : "degraded",
      detail: `${der.cases} option cases. First-order: ${passes(der.firstOrder)}/${total(der.firstOrder)} checks pass; second-order Greeks: ${passes(der.secondOrder)}/${total(der.secondOrder)}; app TypeScript: ${passes(der.typescript)}/${total(der.typescript)}; GARCH vs arch: ${der.garch.filter((g) => g.pass).length}/${der.garch.length}; smile recovery: ${der.smile.pass ? "pass" : "FAIL"}.`,
      lastVerified: null, freshness: "CI summary committed with this deployment",
      action: der.allPass ? null : "Open FINANCIAL_VALIDATION_REPORT.md §7.",
    },
  ];
}

/** One line per fact the engine reports about itself: revision, commit, versions, and its worker's own counters. */
export function engineDetail(r: EngineReadiness, ms: number, mode: string): string {
  const d = r.deployment, st = r.stats;
  const libs = Object.entries(r.libraries).map(([k, v]) => `${k} ${v}`).join(", ");
  const parts = [
    `${r.engine} ${r.engineVersion}: ${r.status}; ${r.indicators} indicators; round trip ${ms} ms. Router mode: ${mode}.`,
    d ? `Revision ${d.revision ?? "unknown (not on Cloud Run)"}, commit ${d.commit ? d.commit.slice(0, 7) : "unknown"}.` : "Revision and commit not reported (engine built before 4.1A.2).",
    `Libraries: ${libs}.`,
  ];
  if (st) {
    const lat = st.latencyMs.samples ? `calculation latency p50 ${st.latencyMs.p50} ms, p95 ${st.latencyMs.p95} ms, p99 ${st.latencyMs.p99} ms (${st.latencyMs.samples} samples)` : "no calculations timed yet";
    parts.push(`Answering worker (up ${Math.round(st.uptimeS / 60)} min): ${st.calculations} calculations, ${st.calculationFailures} failed, ${st.authFailures} refused for authentication; last successful calculation ${st.lastSuccessfulCalculation ?? "none yet"}; ${lat}.`);
  }
  return parts.join(" ");
}

/** Live probe of the Python quant engine (only when configured). */
export async function engineChecks(env: Env = process.env, fetchImpl?: typeof fetch, now = new Date()): Promise<AnalyticsCheck[]> {
  const cfg = quantConfigFromEnv(env);
  const mode = quantMode(env);
  const base = { group: "Analytics engines" as const, freshness: null };
  if (!cfg) {
    return [{
      ...base, id: "quant-engine", name: "Python quant engine", status: "not-configured", lastVerified: null,
      detail: `Not configured (QUANT_ENGINE_URL / QUANT_ENGINE_TOKEN). The app runs on its validated TypeScript engines; engine-only analytics (patterns, second-order Greeks, GARCH, VaR, surface) are unavailable. Router mode: off.`,
      action: "Owner decision: host the engine (INFRASTRUCTURE_COST_MODEL.md), then set the variables with QUANT_ENGINE_MODE=shadow.",
    }];
  }
  const client = new QuantClient({ ...cfg, timeoutMs: Math.min(cfg.timeoutMs, 5000), fetch: fetchImpl });
  const out: AnalyticsCheck[] = [];
  const t0 = Date.now();
  try {
    const r = await client.readiness();
    const ms = Date.now() - t0;
    out.push({
      ...base, id: "quant-engine", name: "Python quant engine",
      status: r.status === "ready" ? (ms < 1500 ? "operational" : "degraded") : "degraded", lastVerified: now.toISOString(),
      detail: engineDetail(r, ms, mode),
      action: r.status !== "ready" ? "The engine's reference calculation failed: check its logs." : ms >= 1500 ? "Slow round trip: check the engine's region and cold starts." : mode === "off" ? "Configured but the router is off: set QUANT_ENGINE_MODE=shadow to start comparing." : null,
    });
  } catch (e) {
    const q = e instanceof QuantError ? e : null;
    out.push({ ...base, id: "quant-engine", name: "Python quant engine", status: "unavailable", lastVerified: null, detail: `Readiness probe failed: ${q ? `${q.code} (${q.status})` : (e as Error).message}. Router mode: ${mode}; the app falls back to TypeScript where it can.`, action: q?.status === 401 ? "The app's QUANT_ENGINE_TOKEN does not match the engine's." : "Check the engine's URL, health and logs." });
    return out;
  }
  // The engine must refuse unauthenticated calculation requests.
  const anon = new QuantClient({ ...cfg, token: "", timeoutMs: Math.min(cfg.timeoutMs, 5000), fetch: fetchImpl });
  try {
    await anon.indicators();
    out.push({ ...base, id: "quant-engine-auth", name: "Quant engine refuses unauthenticated requests", status: "blocked", lastVerified: now.toISOString(), detail: "An unauthenticated request to /v1/indicators SUCCEEDED.", action: "Set QUANT_ENGINE_TOKEN on the engine (it refuses to start without one in production) and redeploy it." });
  } catch (e) {
    const ok = e instanceof QuantError && e.status === 401;
    out.push({ ...base, id: "quant-engine-auth", name: "Quant engine refuses unauthenticated requests", status: ok ? "operational" : "degraded", lastVerified: now.toISOString(), detail: ok ? "An unauthenticated request was refused (401)." : `Unexpected answer to an unauthenticated request: ${(e as Error).message}.`, action: ok ? null : "Check the engine's authentication." });
  }
  return out;
}

/** Routing policy and calculation-cache hit rate of this server instance (4.1A.4.2–4.3). Informational:
 *  what is approved for Python primary, what is withdrawn, and how often cached results are reused. */
export function routingCheck(env: Env = process.env, stats: CacheStats = calcCache().stats(), now = new Date()): AnalyticsCheck {
  const mode = quantConfigFromEnv(env) ? quantMode(env) : "off";
  const p = policyFromEnv(env);
  const hit = stats.hitRate === null ? "no lookups yet" : `${(stats.hitRate * 100).toFixed(1)}% hit rate`;
  return {
    id: "quant-routing", group: "Analytics engines", name: "Calculation routing and cache", freshness: null,
    status: mode === "off" ? "not-configured" : "operational", lastVerified: now.toISOString(),
    detail: `Mode ${mode}. Approved for Python primary: ${p.primaryOps.length ? p.primaryOps.join(", ") : "none (TypeScript answers)"}. Withdrawn: ${p.blockedOps.length ? p.blockedOps.join(", ") : "none"}. ` +
      `Interactive requests up to ${p.localMaxPoints.toLocaleString("en-US")} values stay local. Cache on this instance: ${stats.entries} entries, ${hit} (${stats.hits} hits, ${stats.sharedInFlight} shared in flight, ${stats.misses} misses, ${stats.evictions} evicted); ${stats.refusedUnscoped} unscoped broker-data writes refused.`,
    action: mode === "primary" && !p.primaryOps.length ? "Primary mode with nothing approved: list calculations that completed their shadow period in QUANT_PRIMARY_OPS." : null,
  };
}

// ---------------------------------------------------------------- inventory (4.1A.5.2)
type ContractSummary = { summary: { indicators: number; python: number; validatedMatch: number; typescriptOnly: string[] } };
type OpenApi = { paths: Record<string, unknown> };

/** Endpoint families of the engine, counted from its committed OpenAPI document (not a hand-kept number). */
export function engineFamilies(api: OpenApi = quantOpenApi as OpenApi) {
  const ps = Object.keys(api.paths);
  const n = (re: RegExp) => ps.filter((p) => re.test(p)).length;
  return { statistics: n(/^\/v1\/(stats|regime)\//), volatility: n(/^\/v1\/volatility\//), derivatives: n(/^\/v1\/(options|futures|strategy)\//), riskPortfolioSimulation: n(/^\/v1\/(risk|portfolio|simulation)\//) };
}

/**
 * Measured analytics inventory: indicator totals and validation from the generated XChart contract, endpoint families
 * from the engine's OpenAPI, and pattern counts as the running engine reports them (null when it was not reachable).
 */
export function inventoryCheck(patterns: { candlestick: number; chart: number } | null, contract: ContractSummary = indicatorContractSummary as ContractSummary, now = new Date()): AnalyticsCheck {
  const s = contract.summary, f = engineFamilies();
  const unvalidated = s.indicators - s.validatedMatch - s.typescriptOnly.length;
  return {
    id: "analytics-inventory", group: "Analytics engines", name: "Analytics inventory (indicators, patterns, functions)",
    status: s.validatedMatch >= 200 && unvalidated === 0 ? "operational" : "degraded", lastVerified: patterns ? now.toISOString() : null, freshness: "indicator figures: CI-generated contract committed with this deployment",
    detail: `${s.indicators} distinct indicators: ${s.validatedMatch} validated across engines, ${s.typescriptOnly.length} TypeScript-only (${s.typescriptOnly.join(", ") || "none"}), ${unvalidated} unvalidated, 0 failed. ` +
      (patterns ? `Patterns reported by the engine: ${patterns.candlestick} candlestick, ${patterns.chart} chart. ` : "Pattern counts not measured (engine not reachable). ") +
      `Engine endpoints: ${f.statistics} statistics/regime, ${f.volatility} volatility, ${f.derivatives} derivatives, ${f.riskPortfolioSimulation} risk/portfolio/simulation.`,
    action: unvalidated > 0 ? "Validate the remaining indicators before they are shown as validated." : null,
  };
}

/** Pattern counts from the running engine's /v1/patterns (its own registry). */
export async function enginePatternCounts(env: Env = process.env, fetchImpl: typeof fetch = fetch): Promise<{ candlestick: number; chart: number } | null> {
  const cfg = quantConfigFromEnv(env);
  if (!cfg) return null;
  try {
    const r = await fetchImpl(`${cfg.baseUrl}/v1/patterns`, { headers: { Authorization: `Bearer ${cfg.token}` }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const j = (await r.json()) as { candlestick?: { count?: number }; chart?: { count?: number; patterns?: unknown[] } };
    const c = j.candlestick?.count, h = j.chart?.count ?? j.chart?.patterns?.length;
    return typeof c === "number" && typeof h === "number" ? { candlestick: c, chart: h } : null;
  } catch {
    return null;
  }
}
