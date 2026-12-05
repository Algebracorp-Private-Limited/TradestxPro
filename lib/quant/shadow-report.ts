// Shadow-validation progress against the 4.1A.2.6 acceptance rules, from quant_shadow_observations.
// Pure evaluation (evaluateShadow) is separate from the query so the rules are unit-tested.

export const SHADOW_MIN_DAYS = 14;
export const SHADOW_MIN_SESSIONS = 10;
/** Engine errors and timeouts as a share of all attempts, above which the criteria are not met. */
export const SHADOW_MAX_FAILURE_RATE = 0.05;

/** Conditions the observation period must cover (each at least once), with how each is recognised. */
export const SHADOW_COVERAGE: { id: string; label: string }[] = [
  { id: "trending", label: "Trending market (efficiency ratio ≥ 0.3)" },
  { id: "range", label: "Range-bound market (efficiency ratio < 0.3)" },
  { id: "highVol", label: "High volatility (top third of observed realised volatility)" },
  { id: "lowVol", label: "Low volatility (bottom third)" },
  { id: "daily", label: "Daily timeframe" },
  { id: "intraday", label: "Intraday timeframe" },
  { id: "opening", label: "Market opening (first 30 minutes)" },
  { id: "closing", label: "Market closing (last 30 minutes)" },
  { id: "expiryDay", label: "Expiry session (option chain on its expiry day)" },
  { id: "deepItm", label: "Deep in-the-money options (>5%)" },
  { id: "deepOtm", label: "Deep out-of-the-money options (>5%)" },
  { id: "missingData", label: "Bars with missing values" },
];

export type ShadowStats = {
  total: number; agreed: number; mismatch: number; engineError: number; timeout: number;
  /** First and last attempt of any outcome (reporting). */
  firstAt: Date | null; lastAt: Date | null;
  /** First completed comparison (agreed or mismatch): the observation period starts here. */
  firstCompletedAt: Date | null;
  /** Sessions with at least one completed comparison during market hours. Failures never count. */
  sessions: number; byOp: Record<string, number>;
  pyMs: { p50: number | null; p95: number | null; p99: number | null }; tsMsP50: number | null;
  /** Completed comparisons per condition (failed attempts never count toward coverage). */
  coverage: Record<string, number>;
};

export type ShadowVerdict = {
  status: "not-started" | "in-progress" | "criteria-met" | "discrepancies";
  days: number; sessions: number; uncovered: string[]; failureRate: number; summary: string;
};

export function evaluateShadow(s: ShadowStats, now: Date): ShadowVerdict {
  const uncoveredAll = SHADOW_COVERAGE.map((c) => c.label);
  if (!s.total) return { status: "not-started", days: 0, sessions: 0, uncovered: uncoveredAll, failureRate: 0, summary: "No shadow observations yet." };
  const failureRate = (s.engineError + s.timeout) / s.total;
  const completed = s.agreed + s.mismatch;
  if (!completed || !s.firstCompletedAt) {
    return { status: "in-progress", days: 0, sessions: 0, uncovered: uncoveredAll, failureRate, summary: `${s.total} attempts, none completed: ${s.engineError} engine errors, ${s.timeout} timeouts. The observation period has not started.` };
  }
  const days = Math.floor((now.getTime() - s.firstCompletedAt.getTime()) / 86_400_000);
  const uncovered = SHADOW_COVERAGE.filter((c) => !(s.coverage[c.id] > 0)).map((c) => c.label);
  const period = days >= SHADOW_MIN_DAYS && s.sessions >= SHADOW_MIN_SESSIONS;
  const reliable = failureRate <= SHADOW_MAX_FAILURE_RATE;
  const status = s.mismatch > 0 ? "discrepancies" : period && uncovered.length === 0 && reliable ? "criteria-met" : "in-progress";
  const lat = s.pyMs.p50 !== null ? ` Engine latency p50 ${s.pyMs.p50} ms, p95 ${s.pyMs.p95} ms, p99 ${s.pyMs.p99} ms.` : "";
  const summary = `${completed} completed comparisons over ${days} days and ${s.sessions} NSE sessions (need ≥${SHADOW_MIN_DAYS} days and ≥${SHADOW_MIN_SESSIONS} sessions): ${s.agreed} agreed, ${s.mismatch} mismatched; plus ${s.engineError} engine errors and ${s.timeout} timeouts (failure rate ${(failureRate * 100).toFixed(1)}%, limit ${SHADOW_MAX_FAILURE_RATE * 100}%).${lat} ${uncovered.length ? `Not yet covered: ${uncovered.join("; ")}.` : "All required conditions covered."}`;
  return { status, days, sessions: s.sessions, uncovered, failureRate, summary };
}

type Sql = Awaited<ReturnType<typeof import("../db.ts").db>>;

/** Aggregates the register (null when migration 008 is not applied). */
export async function shadowStats(sql: Sql): Promise<ShadowStats | null> {
  const [t] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.quant_shadow_observations')::text AS t`;
  if (!t?.t) return null;
  const [r] = await sql<{
    total: number; agreed: number; mismatch: number; engine_error: number; timeout: number; first_at: Date | null; last_at: Date | null; first_done_at: Date | null; sessions: number;
    p50: number | null; p95: number | null; p99: number | null; ts50: number | null;
    trending: number; range: number; daily: number; intraday: number; opening: number; closing: number; expiry_day: number; deep_itm: number; deep_otm: number; missing: number; high_vol: number; low_vol: number;
  }[]>`
    WITH o AS (SELECT *, outcome IN ('agreed', 'mismatch') AS done FROM quant_shadow_observations),
    vol AS (SELECT percentile_cont(ARRAY[0.333, 0.667]) WITHIN GROUP (ORDER BY (conditions->>'realizedVolAnn20')::float) AS q FROM o WHERE done AND conditions ? 'realizedVolAnn20')
    SELECT count(*)::int AS total,
      count(*) FILTER (WHERE outcome = 'agreed')::int AS agreed,
      count(*) FILTER (WHERE outcome = 'mismatch')::int AS mismatch,
      count(*) FILTER (WHERE outcome = 'engine-error')::int AS engine_error,
      count(*) FILTER (WHERE outcome = 'timeout')::int AS timeout,
      min(observed_at) AS first_at, max(observed_at) AS last_at,
      min(observed_at) FILTER (WHERE done) AS first_done_at,
      count(DISTINCT session_d) FILTER (WHERE done AND market_phase IN ('opening', 'session', 'closing'))::int AS sessions,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY py_ms) FILTER (WHERE done) AS p50,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY py_ms) FILTER (WHERE done) AS p95,
      percentile_cont(0.99) WITHIN GROUP (ORDER BY py_ms) FILTER (WHERE done) AS p99,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY ts_ms) FILTER (WHERE done) AS ts50,
      count(*) FILTER (WHERE done AND conditions->>'trend' = 'trending')::int AS trending,
      count(*) FILTER (WHERE done AND conditions->>'trend' = 'range')::int AS range,
      count(*) FILTER (WHERE done AND op = 'indicators.core' AND (conditions->>'intraday')::boolean IS FALSE)::int AS daily,
      count(*) FILTER (WHERE done AND op = 'indicators.core' AND (conditions->>'intraday')::boolean IS TRUE)::int AS intraday,
      count(*) FILTER (WHERE done AND market_phase = 'opening')::int AS opening,
      count(*) FILTER (WHERE done AND market_phase = 'closing')::int AS closing,
      count(*) FILTER (WHERE done AND (conditions->>'expiryDay')::boolean IS TRUE)::int AS expiry_day,
      count(*) FILTER (WHERE done AND (conditions->>'deepItm')::int > 0)::int AS deep_itm,
      count(*) FILTER (WHERE done AND (conditions->>'deepOtm')::int > 0)::int AS deep_otm,
      count(*) FILTER (WHERE done AND missing_bars > 0)::int AS missing,
      count(*) FILTER (WHERE done AND (conditions->>'realizedVolAnn20')::float >= (SELECT q[2] FROM vol))::int AS high_vol,
      count(*) FILTER (WHERE done AND (conditions->>'realizedVolAnn20')::float <= (SELECT q[1] FROM vol))::int AS low_vol
    FROM o`;
  const ops = await sql<{ op: string; n: number }[]>`SELECT op, count(*)::int AS n FROM quant_shadow_observations GROUP BY op`;
  const rnd = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);
  return {
    total: r.total, agreed: r.agreed, mismatch: r.mismatch, engineError: r.engine_error, timeout: r.timeout, firstAt: r.first_at, lastAt: r.last_at, firstCompletedAt: r.first_done_at, sessions: r.sessions,
    byOp: Object.fromEntries(ops.map((o) => [o.op, o.n])),
    pyMs: { p50: rnd(r.p50), p95: rnd(r.p95), p99: rnd(r.p99) }, tsMsP50: rnd(r.ts50),
    coverage: { trending: r.trending, range: r.range, highVol: r.high_vol, lowVol: r.low_vol, daily: r.daily, intraday: r.intraday, opening: r.opening, closing: r.closing, expiryDay: r.expiry_day, deepItm: r.deep_itm, deepOtm: r.deep_otm, missingData: r.missing },
  };
}
