// Shadow validation on production inputs (4.1A.2.6).
//
// While QUANT_ENGINE_MODE=shadow, production call sites that already computed something in TypeScript
// hand the same inputs to the Python engine in the background; the two answers are compared at the
// documented tolerance (router.ts SHADOW_TOL) and one row per comparison (or failed engine call) is
// written to quant_shadow_observations (migration 008). TypeScript stays authoritative: nothing the user
// sees changes and the comparison never delays a response (it runs after the response via next/server
// `after()`).
//
// Sampled: each (operation, symbol, timeframe) is compared at most once per QUANT_SHADOW_COOLDOWN_MIN
// minutes per server process (default 10), so a busy agent tick cannot flood the engine or the table.
// Rows hold calculation metadata only: no user ids, no prices. A comparison where one engine produced a
// value and the other did not is a mismatch with max_diff NULL (infinite).

import { TradingCalendar } from "../xchart-sdk/calendar/index.ts";
import { compareOptions, compareSeries, localIndicator, localOption, router as sharedRouter, type CalcRouter, type ShadowResult } from "./router.ts";
import { type OptionResult, type QuantClient } from "./client.ts";
import type { OptionContract, Series } from "./types.gen.ts";
import { daysToExpiryAt, RISK_FREE_RATE } from "../options/conventions.ts";

export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
export type Observation = ShadowResult & {
  op: string; symbol: string | null; timeframe: string | null; at: Date; sessionD: string; marketPhase: MarketPhase;
  missingBars: number; conditions: Record<string, unknown>;
};
export type MarketPhase = "pre-open" | "opening" | "session" | "closing" | "after-close" | "closed-day";

const NSE = new TradingCalendar("NSE");
const RISK_FREE = RISK_FREE_RATE;

/** NSE session date and phase at an instant: opening = first 30 minutes, closing = last 30. */
export function marketPhase(now: Date): { sessionD: string; phase: MarketPhase } {
  const t = Math.floor(now.getTime() / 1000);
  const sessionD = NSE.localDate(t);
  const b = NSE.regularBounds(sessionD);
  if (!b) return { sessionD, phase: "closed-day" };
  if (t < b.open) return { sessionD, phase: "pre-open" };
  if (t >= b.close) return { sessionD, phase: "after-close" };
  if (t < b.open + 1800) return { sessionD, phase: "opening" };
  if (t >= b.close - 1800) return { sessionD, phase: "closing" };
  return { sessionD, phase: "session" };
}

/** Indicators compared on every sampled bar load: the ones the app's agents and setups rely on. */
export const SHADOW_INDICATORS: { key: string; indicator: string; params?: Record<string, number> }[] = [
  { key: "sma", indicator: "sma" },
  { key: "ema", indicator: "ema" },
  { key: "rsi14", indicator: "rsi" },
  { key: "macd", indicator: "macd" },
  { key: "atr14", indicator: "atr" },
  { key: "adx14", indicator: "adx" },
  { key: "bb20", indicator: "bb" },
  { key: "stoch", indicator: "stoch" },
  { key: "supertrend", indicator: "supertrend" },
  { key: "cci", indicator: "cci" },
  { key: "obv", indicator: "obv" },
  { key: "mfi", indicator: "mfi" },
];

export function seriesFromBars(bars: Bar[]): Series {
  const n = (x: number) => (Number.isFinite(x) ? x : null);
  return { time: bars.map((b) => b.t), open: bars.map((b) => n(b.o)), high: bars.map((b) => n(b.h)), low: bars.map((b) => n(b.l)), close: bars.map((b) => n(b.c)), volume: bars.map((b) => n(b.v)) };
}

/** Market conditions of a bar series, so the register can show coverage (trending/range, high/low volatility). */
export function barConditions(bars: Bar[]): Record<string, unknown> {
  const c = bars.map((b) => b.c).filter(Number.isFinite);
  const k = Math.min(20, c.length - 1);
  if (k < 5) return { bars: bars.length };
  const tail = c.slice(-k - 1);
  let path = 0;
  const rets: number[] = [];
  for (let i = 1; i < tail.length; i++) {
    path += Math.abs(tail[i] - tail[i - 1]);
    if (tail[i - 1] > 0 && tail[i] > 0) rets.push(Math.log(tail[i] / tail[i - 1]));
  }
  const er = path > 0 ? Math.abs(tail[tail.length - 1] - tail[0]) / path : 0;
  const mean = rets.reduce((a, b) => a + b, 0) / (rets.length || 1);
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  const step = bars.length > 1 ? bars[bars.length - 1].t - bars[bars.length - 2].t : 86_400;
  const intraday = step < 86_400;
  const perYear = intraday ? (22_500 / Math.max(60, step)) * 250 : 250; // 375 trading minutes a day
  return { bars: bars.length, intraday, efficiencyRatio20: round(er, 3), trend: er >= 0.3 ? "trending" : "range", realizedVolAnn20: round(sd * Math.sqrt(perYear), 4) };
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

// ------------------------------------------------------------------ sampling
const lastRun = new Map<string, number>();
export function shouldSample(key: string, nowMs: number, env: Record<string, string | undefined> = process.env): boolean {
  const min = Number(env.QUANT_SHADOW_COOLDOWN_MIN ?? 10);
  const cooldown = (Number.isFinite(min) && min >= 0 ? min : 10) * 60_000;
  const prev = lastRun.get(key);
  if (prev !== undefined && nowMs - prev < cooldown) return false;
  lastRun.set(key, nowMs);
  if (lastRun.size > 5000) lastRun.delete(lastRun.keys().next().value as string);
  return true;
}
export const resetSampling = () => lastRun.clear();

// ------------------------------------------------------------------ comparisons
function observation(r: ShadowResult, op: string, symbol: string | null, timeframe: string | null, now: Date, missingBars: number, conditions: Record<string, unknown>): Observation {
  const { sessionD, phase } = marketPhase(now);
  return { ...r, op, symbol, timeframe, at: now, sessionD, marketPhase: phase, missingBars, conditions };
}

/** Core indicators on a bar series: TypeScript (the registry functions the app uses) vs the engine's batch. */
export async function shadowIndicators(router: CalcRouter, symbol: string, timeframe: string, bars: Bar[], now = new Date()): Promise<Observation | null> {
  if (bars.length < 30) return null;
  // Indicators withdrawn from the engine (QUANT_BLOCKED_OPS, e.g. "indicator.rsi") are left out of the comparison.
  const items = SHADOW_INDICATORS.filter((it) => !router.isBlocked(`indicator.${it.indicator}`));
  if (!items.length) return null;
  const data = seriesFromBars(bars);
  const local = () => Object.fromEntries(items.map((it) => [it.key, localIndicator(it.indicator, it.params ?? {}, data)]));
  const remote = async (c: QuantClient) => {
    const res = await c.batch({ data, items: items.map((it) => ({ key: it.key, indicator: it.indicator, params: it.params ?? {} })) });
    const out: Record<string, Record<string, (number | null)[]>> = {};
    for (const r of res.results) if (r.ok && r.result) out[r.key] = r.result.outputs as Record<string, (number | null)[]>;
    return out;
  };
  const diff = (a: Record<string, Record<string, (number | null)[]>>, b: Record<string, Record<string, (number | null)[]>>) => {
    let compared = 0, maxDiff = 0;
    for (const k of Object.keys(a)) {
      if (!b[k]) {
        compared++;
        maxDiff = Infinity; // the engine failed an indicator TypeScript computed
        continue;
      }
      const d = compareSeries(a[k], b[k]);
      compared += d.compared;
      maxDiff = Math.max(maxDiff, d.maxDiff);
    }
    return { compared, maxDiff };
  };
  const r = await router.shadowCompare(`indicators.core`, local, remote, diff);
  if (!r) return null;
  const missing = bars.filter((b) => ![b.o, b.h, b.l, b.c].every(Number.isFinite)).length;
  return observation(r, "indicators.core", symbol, timeframe, now, missing, barConditions(bars));
}

type ChainLike = { underlying: string; expiry: string; spot: number; rows: { strike: number; ce: { ltp: number | null } | null; pe: { ltp: number | null } | null }[] };

/** The contracts compared on a chain: three strikes either side of the money and the two farthest at each end. */
export function shadowContracts(ch: ChainLike, now: Date): OptionContract[] {
  const days = daysToExpiryAt(ch.expiry, now); // to 15:30 IST on expiry
  if (!(days > 0) || !(ch.spot > 0)) return [];
  const rows = [...ch.rows].sort((a, b) => a.strike - b.strike);
  const atm = rows.reduce((best, r, i) => (Math.abs(r.strike - ch.spot) < Math.abs(rows[best].strike - ch.spot) ? i : best), 0);
  const pick = new Set<number>();
  for (let i = atm - 3; i <= atm + 3; i++) if (i >= 0 && i < rows.length) pick.add(i);
  for (const i of [0, 1, rows.length - 2, rows.length - 1]) if (i >= 0 && i < rows.length) pick.add(i);
  const out: OptionContract[] = [];
  for (const i of [...pick].sort((a, b) => a - b)) {
    const r = rows[i];
    for (const [right, leg] of [["CE", r.ce], ["PE", r.pe]] as const) {
      const p = leg?.ltp;
      if (p != null && Number.isFinite(p) && p > 0) out.push({ underlying: ch.spot, strike: r.strike, days, r: RISK_FREE, q: 0, right, premium: p });
    }
  }
  return out;
}

/** Implied volatility, price and first-order Greeks on live chain premiums: TypeScript vs the engine. */
export async function shadowOptions(router: CalcRouter, ch: ChainLike, now = new Date()): Promise<Observation | null> {
  const contracts = shadowContracts(ch, now);
  if (!contracts.length) return null;
  const r = await router.shadowCompare("options.price", () => contracts.map(localOption), async (c) => (await c.optionsPrice({ contracts })).results as OptionResult[], compareOptions);
  if (!r) return null;
  const money = contracts.map((c) => (c.right === "CE" ? ch.spot / c.strike : c.strike / ch.spot) - 1);
  // Expiry session: the NSE (IST) session date is the expiry date and the market is open, not merely
  // "less than a day to go" (which is already true after the close on the day before).
  const { sessionD, phase } = marketPhase(now);
  const expiryDay = sessionD === ch.expiry && (phase === "opening" || phase === "session" || phase === "closing");
  const conditions = {
    contracts: contracts.length, daysToExpiry: round(contracts[0].days, 2), expiryDay,
    deepItm: money.filter((m) => m > 0.05).length, deepOtm: money.filter((m) => m < -0.05).length, nearAtm: money.filter((m) => Math.abs(m) <= 0.01).length,
  };
  return observation(r, "options.price", ch.underlying, ch.expiry, now, 0, conditions);
}

// ------------------------------------------------------------------ recording
type Sql = Awaited<ReturnType<typeof import("../db.ts").db>>;
// Only a found table is cached for good. A missing one is looked up again after TABLE_RECHECK_MS, so
// applying migration 008 while shadow mode is already on takes effect without restarting the server.
const TABLE_RECHECK_MS = 5 * 60_000;
let tableReady = false;
let tableCheckedAt = -Infinity;

export async function recordObservation(o: Observation, getSql: () => Promise<Sql> = async () => (await import("../db.ts")).db(), nowMs: number = Date.now()): Promise<boolean> {
  const sql = await getSql();
  if (!tableReady && nowMs - tableCheckedAt >= TABLE_RECHECK_MS) {
    const [r] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.quant_shadow_observations')::text AS t`;
    tableReady = Boolean(r?.t);
    tableCheckedAt = nowMs;
  }
  if (!tableReady) return false; // migration 008 not applied yet: comparisons still go to the logs
  const num = (x: number) => (Number.isFinite(x) ? x : null);
  await sql`
    INSERT INTO quant_shadow_observations (observed_at, session_d, market_phase, op, symbol, timeframe, outcome, compared, max_diff, tolerance, ts_ms, py_ms, error_code, missing_bars, conditions, engine_revision)
    VALUES (${o.at}, ${o.sessionD}, ${o.marketPhase}, ${o.op}, ${o.symbol}, ${o.timeframe}, ${o.outcome}, ${o.compared}, ${num(o.maxDiff)}, ${o.tolerance}, ${num(o.tsMs)}, ${num(o.pyMs)}, ${o.errorCode}, ${o.missingBars}, ${sql.json(o.conditions as never)}, ${o.engineRevision})`;
  return true;
}
export const resetRecorder = () => {
  tableReady = false;
  tableCheckedAt = -Infinity;
};

/** Runs `task` after the response is sent (next/server `after`), or in the background outside a request. */
export async function defer(task: () => Promise<unknown>): Promise<void> {
  const run = () => task().catch((e) => console.warn(JSON.stringify({ component: "quant-shadow", event: "shadow_failed", message: (e as Error).message })));
  try {
    const { after } = await import("next/server");
    after(run);
  } catch {
    void run();
  }
}

/** Production hook: compare and record in the background when the router is in shadow mode. */
export function shadowAfter(kind: "indicators" | "options", key: string, make: (r: CalcRouter) => Promise<Observation | null>, r: CalcRouter = sharedRouter()): boolean {
  if (r.mode !== "shadow" || !shouldSample(`${kind}|${key}`, Date.now())) return false;
  void defer(async () => {
    const o = await make(r);
    if (o) await recordObservation(o);
  });
  return true;
}
