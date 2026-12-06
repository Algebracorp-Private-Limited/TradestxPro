// Quantitative evidence for Equity AI (4.1A.4.5): validated engine analytics attached to an existing equity setup.
//
// Additive only. The setup's status, levels, score and regime label are computed exactly as before; this module adds
// a separate evidence block that the page shows and the AI explanation may cite. Each item is either a value with
// its provenance or `available: false` with the reason, so a missing engine never looks like a neutral reading.
//
//   patterns     chart patterns confirmed in the last 20 bars (shared with MarketScan, cached per bar set)
//   trend        least-squares slope of log close over 120 sessions, Newey-West errors (statistical trend)
//   volatility   realised volatility, its percentile, GARCH next/long-run, Markov-switching state, change points
//   risk         1-day historical VaR / ES at 95% from daily log returns
//   relative     60-session return minus the NIFTY 50's (percentage points), computed here from EOD closes
//
// Only the engine-only analytics go to the Python engine (router.engineOnly: withdrawn ops, circuit breaker,
// timeouts, cache). Relative strength is plain arithmetic on two closes and stays local.
import { contentVersion } from "../../quant/cache.ts";
import type { CalcRouter } from "../../quant/router.ts";
import type { Bar } from "../market-data/data.ts";
import { patternEvidence, type PatternEvidence } from "../market-scan/patterns.ts";

type Unavailable = { available: false; reason: string };
type Prov = { source: "python-quant-engine"; engineVersion: string | null; computedAt: string | null; cached: boolean };
type Item<T> = ({ available: true } & T & { provenance: Prov }) | Unavailable;

export type TrendEvidence = { sessions: number; slopePctPerYear: number; tStat: number; pValue: number; significant: boolean; rSquared: number; note: string };
export type VolatilityEvidence = {
  rv20AnnualPct: number | null; rv60AnnualPct: number | null; rv20Percentile: number | null; level: string | null; direction: string | null;
  garchNextAnnualPct: number | null; garchLongRunAnnualPct: number | null; markovState: string | null; markovProbability: number | null; periodsSinceChangePoint: number | null;
  limitations: string;
};
export type RiskEvidence = { confidence: number; horizonDays: number; observations: number; historicalVarPct: number; historicalEsPct: number; parametricVarPct: number | null; note: string };
export type RelativeEvidence = { benchmark: string; sessions: number; stockReturnPct: number; benchmarkReturnPct: number; relativePct: number; source: "typescript"; note: string };

export type EquityQuantEvidence = {
  modelVersion: typeof QUANT_EVIDENCE_VERSION;
  dataVersion: string;
  patterns: PatternEvidence;
  trend: Item<TrendEvidence>;
  volatility: Item<VolatilityEvidence>;
  risk: Item<RiskEvidence>;
  relative: ({ available: true } & RelativeEvidence) | Unavailable;
};

export const QUANT_EVIDENCE_VERSION = "equity-quant-evidence-1";
const TREND_SESSIONS = 120;
const RS_SESSIONS = 60;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const get = (o: unknown, ...path: string[]): unknown => path.reduce<unknown>((x, k) => (x && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined), o);

/** Daily log returns of closes (finite, positive closes only). */
export function logReturns(bars: Bar[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const a = bars[i - 1].c, b = bars[i].c;
    if (a > 0 && b > 0) out.push(Math.log(b / a));
  }
  return out;
}

/** 60-session return of the stock minus the benchmark's, aligned on dates both have. */
export function relativeStrength(bars: Bar[], benchmark: Bar[], sessions = RS_SESSIONS): EquityQuantEvidence["relative"] {
  if (!benchmark.length) return { available: false, reason: "no NIFTY 50 history in the database" };
  const bench = new Map(benchmark.map((b) => [b.t, b.c]));
  const common = bars.filter((b) => bench.has(b.t));
  if (common.length <= sessions) return { available: false, reason: `fewer than ${sessions + 1} sessions shared with the NIFTY 50` };
  const a = common[common.length - 1 - sessions], z = common[common.length - 1];
  const ba = bench.get(a.t)!, bz = bench.get(z.t)!;
  if (!(a.c > 0 && z.c > 0 && ba > 0 && bz > 0)) return { available: false, reason: "a non-positive close in the window" };
  const s = (z.c / a.c - 1) * 100, m = (bz / ba - 1) * 100;
  return {
    available: true, benchmark: "NIFTY 50", sessions, stockReturnPct: r4(s), benchmarkReturnPct: r4(m), relativePct: r4(s - m), source: "typescript",
    note: "Simple price returns over the same sessions (no dividends). Positive means the stock outperformed the index.",
  };
}

function prov(r: { provenance?: unknown; computedAt?: string; cached?: boolean }): Prov {
  return { source: "python-quant-engine", engineVersion: (get(r.provenance, "engineVersion") as string | undefined) ?? null, computedAt: r.computedAt ?? null, cached: r.cached === true };
}

/**
 * Collects the evidence. `budgetMs` bounds the whole call: anything not back in time is reported unavailable
 * ("timed out"), and the equity analysis itself never waits on the engine beyond it.
 */
export async function equityQuantEvidence(router: CalcRouter | null, instrument: string, bars: Bar[], benchmark: Bar[], budgetMs = 4000): Promise<EquityQuantEvidence> {
  const returns = logReturns(bars);
  const data = { time: bars.map((b) => b.t), open: bars.map((b) => b.o), high: bars.map((b) => b.h), low: bars.map((b) => b.l), close: bars.map((b) => b.c), volume: bars.map((b) => b.v) };
  const dataVersion = contentVersion(data);
  const relative = relativeStrength(bars, benchmark);
  const base = { modelVersion: QUANT_EVIDENCE_VERSION, dataVersion, relative } as const;
  const off: Unavailable = { available: false, reason: !router || router.mode === "off" ? "the quant engine is not enabled" : "" };
  if (!router || router.mode === "off") return { ...base, patterns: off, trend: off, volatility: off, risk: off };

  const cacheAs = { instrument, dataVersion, timeframe: "1D", source: "eod", scope: "public" as const, freshness: "eod" as const };
  const tail = bars.slice(-TREND_SESSIONS);
  const trendCall = async (): Promise<EquityQuantEvidence["trend"]> => {
    if (tail.length < TREND_SESSIONS || tail.some((b) => !(b.c > 0))) return { available: false, reason: `needs ${TREND_SESSIONS} sessions of positive closes` };
    const y = tail.map((b) => Math.log(b.c));
    const r = await router.engineOnly("stats.regression", (c) => c.regression({ y, x: { t: y.map((_, i) => i) }, covariance: "HAC" }), {}, { ...cacheAs, params: { trend: TREND_SESSIONS } });
    if (!r.available) return r;
    const coef = (get(r.value, "result", "coefficients") as { name: string; estimate: number; t: number; pValue: number; significant: boolean }[] | undefined)?.find((x) => x.name === "t");
    const r2 = num(get(r.value, "result", "rSquared"));
    if (!coef || r2 === null) return { available: false, reason: "the engine returned no trend coefficient" };
    return {
      available: true, sessions: TREND_SESSIONS, slopePctPerYear: r4((Math.exp(coef.estimate * 252) - 1) * 100), tStat: r4(coef.t), pValue: r4(coef.pValue), significant: coef.significant, rSquared: r4(r2),
      note: "Least-squares slope of log price on time, Newey-West standard errors, annualised over 252 sessions. Describes the past; not a forecast.",
      provenance: prov({ provenance: get(r.value, "provenance"), computedAt: r.computedAt, cached: r.cached }),
    };
  };
  const volCall = async (): Promise<EquityQuantEvidence["volatility"]> => {
    if (returns.length < 120) return { available: false, reason: "needs at least 120 daily returns" };
    const asOf = new Date(bars[bars.length - 1].t * 1000).toISOString().slice(0, 10);
    const r = await router.engineOnly("regime.statistical", (c) => c.statisticalRegime({ returns, asOf, dataVersion }), {}, { ...cacheAs, params: { returns: returns.length } });
    if (!r.available) return r;
    const res = get(r.value, "result");
    const ev = get(res, "volatilityRegime", "evidence");
    const cps = get(res, "changePoints", "periodsSinceLastChange");
    return {
      available: true,
      rv20AnnualPct: num(get(ev, "rv20AnnualPct")), rv60AnnualPct: num(get(ev, "rv60AnnualPct")), rv20Percentile: num(get(ev, "rv20Percentile")),
      level: (get(res, "volatilityRegime", "level") as string) ?? null, direction: (get(res, "volatilityRegime", "direction") as string) ?? null,
      garchNextAnnualPct: num(get(res, "garch", "nextVolAnnualPct")), garchLongRunAnnualPct: num(get(res, "garch", "longRunVolAnnualPct")),
      markovState: (get(res, "markovSwitching", "current", "state") as string) ?? null, markovProbability: num(get(res, "markovSwitching", "current", "probability")),
      periodsSinceChangePoint: num(cps),
      limitations: "Percentiles are relative to this stock's own history. Markov states are statistical (mean and volatility), not market labels; probabilities are filtered (no look-ahead).",
      provenance: prov({ provenance: get(r.value, "provenance"), computedAt: r.computedAt, cached: r.cached }),
    };
  };
  const riskCall = async (): Promise<EquityQuantEvidence["risk"]> => {
    if (returns.length < 250) return { available: false, reason: "needs at least 250 daily returns" };
    const window = returns.slice(-500);
    const r = await router.engineOnly("risk.var", (c) => c.valueAtRisk({ returns: window, confidence: 0.95, horizon: 1 }), {}, { ...cacheAs, params: { var: window.length } });
    if (!r.available) return r;
    const res = get(r.value, "result");
    const v = num(get(res, "historical", "var")), es = num(get(res, "historical", "es"));
    if (v === null || es === null) return { available: false, reason: "the engine returned no VaR" };
    const pv = num(get(res, "parametricNormal", "var"));
    return {
      available: true, confidence: 0.95, horizonDays: 1, observations: window.length, historicalVarPct: r4(v * 100), historicalEsPct: r4(es * 100), parametricVarPct: pv === null ? null : r4(pv * 100),
      note: "Historical 1-day loss not exceeded on 95% of past days (VaR) and the average loss beyond it (ES), from daily log returns. Past losses do not bound future ones.",
      provenance: prov({ provenance: get(r.value, "provenance"), computedAt: r.computedAt, cached: r.cached }),
    };
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"late">((res) => (timer = setTimeout(() => res("late"), budgetMs)));
  const late: Unavailable = { available: false, reason: "the quant engine did not answer in time" };
  const bounded = <T>(p: Promise<T>) => Promise.race([p.catch((e): Unavailable => ({ available: false, reason: `engine error: ${e instanceof Error ? e.message : String(e)}` })), timedOut.then(() => late)]);
  try {
    const [patterns, trend, volatility, risk] = await Promise.all([
      bounded(patternEvidence(router, bars, 20, instrument)), bounded(trendCall()), bounded(volCall()), bounded(riskCall()),
    ]);
    return { ...base, patterns: patterns as PatternEvidence, trend: trend as EquityQuantEvidence["trend"], volatility: volatility as EquityQuantEvidence["volatility"], risk: risk as EquityQuantEvidence["risk"] };
  } finally {
    clearTimeout(timer);
  }
}

/** The evidence in the compact form the AI explanation receives (numbers only from the engine or this module). */
export function quantFacts(q: EquityQuantEvidence | null) {
  if (!q) return null;
  const a = <T extends { available: boolean }>(x: T) => (x.available ? x : { available: false, reason: (x as unknown as Unavailable).reason });
  // Provenance and prose notes stay out of the facts: only values the model may cite.
  const strip = (x: object) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== "provenance" && k !== "note" && k !== "limitations"));
  return {
    modelVersion: q.modelVersion,
    chartPatterns: q.patterns.available ? q.patterns.recent : { available: false, reason: q.patterns.reason },
    statisticalTrend: q.trend.available ? strip(q.trend) : a(q.trend),
    volatility: q.volatility.available ? strip(q.volatility) : a(q.volatility),
    risk: q.risk.available ? strip(q.risk) : a(q.risk),
    relativeStrength: q.relative.available ? strip(q.relative) : a(q.relative),
    limitations: "Statistical descriptions of past prices. None of them is a probability of profit or a forecast.",
  };
}
