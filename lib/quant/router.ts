// Calculation router: one entry point for analytics that both engines can compute, choosing between the
// app's own TypeScript (always available, validated against the Python engine in CI) and the Python quant
// engine (when configured).
//
// QUANT_ENGINE_MODE:
//   off      (default) TypeScript only; nothing is sent to the engine.
//   shadow   TypeScript answers; the engine is called too and every disagreement beyond tolerance is logged.
//            Used to prove a deployed engine against production inputs before switching to it.
//   primary  The engine answers; on a timeout, network error, rate limit or server error the router falls back
//            to TypeScript and says so in the result. A circuit breaker stops calling an engine that keeps
//            failing (3 consecutive failures → TypeScript for 60 s).
// Engine-only analytics (patterns, GARCH, VaR, volatility surface, second-order Greeks) report
// `available: false` with the reason when the engine is off or down; they never fabricate a value.
//
// Routing policy (4.1A.4.2), applied on top of the mode:
//   QUANT_PRIMARY_OPS   comma-separated calculations approved for Python primary (exact ids or a prefix ending
//                       in "*", e.g. "options.price,indicator.*"). Unset or empty: none approved, so primary
//                       mode still computes in TypeScript and says why. Approval follows a completed shadow
//                       period (≥ 14 days and ≥ 10 NSE sessions) for that calculation.
//   QUANT_BLOCKED_OPS   calculations whose validation failed or is withdrawn: never sent to the engine
//                       (TypeScript where it exists, otherwise reported unavailable).
//   QUANT_LOCAL_MAX_POINTS  interactive requests at or below this many input values (default 5000) stay in
//                       TypeScript: a chart redraw is faster locally than a network round trip.
//   QUANT_MAX_POINTS_PER_CALL  inputs larger than this (default 2,000,000) are not sent in one engine call.
// A caller can also pass its entitlement (engine-only analytics the user's plan does not include are
// reported unavailable, not computed) and its latency budget (a budget below the engine's typical round
// trip keeps the calculation local). Every result says which engine answered and why (`decision`).
//
// Server-side only (the client carries the service token).

import { BUILTIN_INDICATORS } from "../xchart-sdk/indicators/builtins.ts";
import { NATIVE_INDICATORS } from "../xchart-sdk/indicators/native/index.ts";
import type { IndicatorDefinition } from "../xchart-sdk/indicators/types.ts";
import { bsGreeks, bsPrice } from "../options/bs.ts";
import { black76Greeks, black76Price } from "../intelligence/options/pricing.ts";
import { QuantClient, QuantError, quantConfigFromEnv, type GreeksOut, type OptionResult } from "./client.ts";
import { INDICATOR_INPUTS, type OptionContract, type Series } from "./types.gen.ts";
import { CacheScopeError, calcCache, contentVersion, stableJson, type CacheKey, type CalcCache, type Freshness, type Scope } from "./cache.ts";
import { RISK_FREE_RATE } from "../options/conventions.ts";

export type Mode = "off" | "shadow" | "primary";
export type Source = "typescript" | "python";
export type Routed<T> = {
  value: T; source: Source; fallback?: string; shadow?: { compared: number; maxDiff: number; agreed: boolean };
  /** Why this engine answered (policy decision), for provenance and audit. */
  decision?: string;
  /** When the value was computed (ISO). A cached value keeps its original time. */
  computedAt?: string;
  /** True when served from the calculation cache. */
  cached?: boolean;
};
export type Unavailable = { available: false; reason: string };

/** What the caller knows about this request. */
export type RouteContext = {
  /** Input size (bars × columns, or contracts). */
  points?: number;
  /** A user waiting on screen (chart redraw, form) rather than a background job. */
  interactive?: boolean;
  /** Longest acceptable wait, ms. */
  latencyBudgetMs?: number;
  /** Whether the user's plan includes engine-only analytics; undefined = not checked by this caller. */
  entitled?: boolean;
};

export type RoutePolicy = {
  /** Approved for Python primary: exact ids, or prefixes ending in "*". ["*"] approves everything. */
  primaryOps: string[];
  blockedOps: string[];
  localMaxPoints: number;
  maxPointsPerCall: number;
  /** Typical engine round trip, ms: a latency budget below this keeps a calculation local. */
  engineLatencyMs: number;
};

const list = (v?: string) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return v !== undefined && v.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : d;
};

/** The policy from the environment. Nothing is approved for primary unless listed. */
export function policyFromEnv(env: Record<string, string | undefined> = process.env): RoutePolicy {
  return {
    primaryOps: list(env.QUANT_PRIMARY_OPS),
    blockedOps: list(env.QUANT_BLOCKED_OPS),
    localMaxPoints: num(env.QUANT_LOCAL_MAX_POINTS, 5_000),
    maxPointsPerCall: num(env.QUANT_MAX_POINTS_PER_CALL, 2_000_000),
    engineLatencyMs: num(env.QUANT_ENGINE_LATENCY_MS, 150),
  };
}

/** Policy for a router built directly (tests, the admin verification run): everything approved. */
export const OPEN_POLICY: RoutePolicy = { primaryOps: ["*"], blockedOps: [], localMaxPoints: 0, maxPointsPerCall: 2_000_000, engineLatencyMs: 0 };

const matches = (patterns: string[], op: string) => patterns.some((p) => p === "*" || p === op || (p.endsWith("*") && op.startsWith(p.slice(0, -1))));
export type ShadowResult = { outcome: "agreed" | "mismatch" | "engine-error" | "timeout"; compared: number; maxDiff: number; tolerance: number; tsMs: number; pyMs: number; errorCode: string | null;
  /** Revision of the engine that answered this comparison (from its own response), null if unknown. */
  engineRevision: string | null;
};

export function quantMode(env: Record<string, string | undefined> = process.env): Mode {
  const m = env.QUANT_ENGINE_MODE?.trim().toLowerCase();
  return m === "shadow" || m === "primary" ? m : "off";
}

type Log = (event: Record<string, unknown>) => void;
const defaultLog: Log = (e) => console.warn(JSON.stringify({ at: new Date().toISOString(), component: "quant-router", ...e }));

/** Tolerance for shadow comparisons, in the scaled units of FINANCIAL_VALIDATION_REPORT.md (price ÷ S, delta, …). */
export const SHADOW_TOL = 1e-6;

export class CalcRouter {
  private failures = 0;
  private openUntil = 0;
  private readonly client: QuantClient | null;
  readonly mode: Mode;
  private readonly log: Log;
  private readonly now: () => number;
  readonly policy: RoutePolicy;
  private readonly cache: CalcCache | null;
  constructor(client: QuantClient | null, mode: Mode, log: Log = defaultLog, now: () => number = Date.now, policy: Partial<RoutePolicy> = {}, cache: CalcCache | null = null) {
    this.client = client;
    this.mode = mode;
    this.log = log;
    this.now = now;
    this.policy = { ...OPEN_POLICY, ...policy };
    this.cache = cache;
  }

  static fromEnv(env: Record<string, string | undefined> = process.env): CalcRouter {
    const cfg = quantConfigFromEnv(env);
    return new CalcRouter(cfg ? new QuantClient(cfg) : null, cfg ? quantMode(env) : "off", defaultLog, Date.now, policyFromEnv(env), calcCache());
  }

  /**
   * Which engine computes `op` (both engines implement it) and why. Pure: no network.
   * "python" only in primary mode, for an approved, unblocked calculation, with the engine reachable,
   * when the request is not a small interactive one and the caller's latency budget allows a round trip.
   */
  decide(op: string, ctx: RouteContext = {}): { engine: Source; reason: string; shadow?: true } {
    const p = this.policy;
    if (!this.client || this.mode === "off") return { engine: "typescript", reason: "engine off: TypeScript only" };
    if (matches(p.blockedOps, op)) return { engine: "typescript", reason: `${op} is blocked for the engine (validation withdrawn)` };
    if (this.now() < this.openUntil) return { engine: "typescript", reason: "engine failing (circuit open): TypeScript" };
    if (this.mode === "shadow") return { engine: "typescript", reason: "shadow: TypeScript answers, engine compared", shadow: true };
    if (!matches(p.primaryOps, op)) return { engine: "typescript", reason: `${op} is not approved for Python primary` };
    if (ctx.interactive && (ctx.points ?? 0) <= p.localMaxPoints) return { engine: "typescript", reason: "small interactive request: computed locally (no network call)" };
    if (ctx.latencyBudgetMs !== undefined && ctx.latencyBudgetMs < p.engineLatencyMs) return { engine: "typescript", reason: `latency budget ${ctx.latencyBudgetMs} ms is below the engine round trip` };
    if ((ctx.points ?? 0) > p.maxPointsPerCall) return { engine: "typescript", reason: `input of ${ctx.points} values exceeds the per-call engine limit` };
    return { engine: "python", reason: `${op} approved for Python primary` };
  }

  /** Whether an engine-only analytic can run, and why not. */
  private engineOnlyBlock(op: string, ctx: RouteContext): string | null {
    if (!this.client || this.mode === "off") return "The Python quant engine is not configured (QUANT_ENGINE_URL / QUANT_ENGINE_TOKEN / QUANT_ENGINE_MODE).";
    if (matches(this.policy.blockedOps, op)) return `${op} is withdrawn pending validation.`;
    if (ctx.entitled === false) return "This analysis is not included in your plan.";
    if ((ctx.points ?? 0) > this.policy.maxPointsPerCall) return `The input (${ctx.points} values) is larger than one engine call allows; narrow the range.`;
    if (this.now() < this.openUntil) return "The quant engine is failing; paused for up to a minute.";
    return null;
  }

  /** Whether a calculation is withdrawn from the engine (QUANT_BLOCKED_OPS). */
  isBlocked(op: string): boolean {
    return matches(this.policy.blockedOps, op);
  }

  /** Calculation-cache counters (hit rate) for monitoring; null when this router has no cache. */
  cacheStats() {
    return this.cache?.stats() ?? null;
  }

  get engineAvailable() {
    return this.client !== null && this.mode !== "off" && this.now() >= this.openUntil;
  }

  private ok() {
    this.failures = 0;
  }
  private failed(e: unknown, op: string) {
    const transient = !(e instanceof QuantError) || e.transient;
    if (transient && ++this.failures >= 3) {
      this.openUntil = this.now() + 60_000;
      this.failures = 0;
      this.log({ event: "circuit_open", op, seconds: 60 });
    }
    this.log({ event: "engine_error", op, status: e instanceof QuantError ? e.status : null, code: e instanceof QuantError ? e.code : null, message: (e as Error).message });
    return transient;
  }

  /** Runs an analytic both engines implement. */
  private async route<T>(op: string, local: () => T, remote: (c: QuantClient) => Promise<T>, diff: (a: T, b: T) => { compared: number; maxDiff: number }, ctx: RouteContext = {}): Promise<Routed<T>> {
    const stamp = () => new Date(this.now()).toISOString();
    const d = this.decide(op, ctx);
    if (d.shadow && this.client) {
      const mine = local();
      const computedAt = stamp();
      try {
        const theirs = await remote(this.client);
        this.ok();
        const cmp = diff(mine, theirs);
        const agreed = cmp.maxDiff <= SHADOW_TOL;
        if (!agreed) this.log({ event: "shadow_mismatch", op, ...cmp, tolerance: SHADOW_TOL });
        return { value: mine, source: "typescript", shadow: { ...cmp, agreed }, decision: d.reason, computedAt };
      } catch (e) {
        this.failed(e, op);
        return { value: mine, source: "typescript", decision: d.reason, computedAt };
      }
    }
    if (d.engine === "typescript" || !this.client) return { value: local(), source: "typescript", decision: d.reason, computedAt: stamp() };
    try {
      const v = await remote(this.client);
      this.ok();
      return { value: v, source: "python", decision: d.reason, computedAt: stamp() };
    } catch (e) {
      if (!this.failed(e, op)) throw e; // a request the engine rejected (bad input) is not retried locally
      return { value: local(), source: "typescript", fallback: `quant engine unavailable (${(e as Error).message}); computed in TypeScript`, decision: d.reason, computedAt: stamp() };
    }
  }

  /**
   * Shadow comparison for production call sites (4.1A.2.6): the caller already has its TypeScript answer;
   * the engine computes the same thing and the two are compared. Never changes what the caller shows.
   * Null unless the router is in shadow mode with the circuit closed.
   */
  async shadowCompare<T>(op: string, local: () => T, remote: (c: QuantClient) => Promise<T>, diff: (a: T, b: T) => { compared: number; maxDiff: number }): Promise<ShadowResult | null> {
    if (this.mode !== "shadow" || !this.engineAvailable || !this.client) return null;
    if (matches(this.policy.blockedOps, op)) return null; // withdrawn: never sent to the engine, not even for comparison
    const t0 = performance.now();
    const mine = local();
    const tsMs = performance.now() - t0;
    let engineRevision: string | null = null;
    const client = this.client.withRevisionSink((rev) => {
      engineRevision = rev ?? engineRevision;
    });
    const t1 = performance.now();
    try {
      const theirs = await remote(client);
      const pyMs = performance.now() - t1;
      this.ok();
      const d = diff(mine, theirs);
      const agreed = d.maxDiff <= SHADOW_TOL;
      if (!agreed) this.log({ event: "shadow_mismatch", op, ...d, tolerance: SHADOW_TOL });
      return { outcome: agreed ? "agreed" : "mismatch", ...d, tolerance: SHADOW_TOL, tsMs, pyMs, errorCode: null, engineRevision };
    } catch (e) {
      const pyMs = performance.now() - t1;
      this.failed(e, op);
      const q = e instanceof QuantError ? e : null;
      return { outcome: q?.code === "timeout" ? "timeout" : "engine-error", compared: 0, maxDiff: Number.NaN, tolerance: SHADOW_TOL, tsMs, pyMs, errorCode: q ? `${q.code}${q.status ? ` ${q.status}` : ""}` : "error", engineRevision };
    }
  }

  /** Runs an engine-only analytic. */
  async engineOnly<T>(op: string, call: (c: QuantClient) => Promise<T>, ctx: RouteContext = {}, cacheAs?: Omit<CacheKey, "op" | "engine">): Promise<({ available: true } & Routed<T>) | Unavailable> {
    const blocked = this.engineOnlyBlock(op, ctx);
    if (blocked || !this.client) return { available: false, reason: blocked ?? "The Python quant engine is not configured." };
    const client = this.client;
    try {
      const decision = `${op} is engine-only`;
      if (this.cache && cacheAs) {
        // Concurrent identical requests share one engine call; a failure is not cached.
        const r = await this.cache.getOrCompute({ ...cacheAs, op, engine: "python" }, () => call(client));
        if (!r.cached) this.ok();
        return { available: true, value: r.value, source: "python", decision, computedAt: r.computedAt, cached: r.cached };
      }
      const v = await call(client);
      this.ok();
      return { available: true, value: v, source: "python", decision, computedAt: new Date(this.now()).toISOString() };
    } catch (e) {
      this.failed(e, op);
      return { available: false, reason: (e as Error).message };
    }
  }

  // ------------------------------------------------------------------ options
  optionsPrice(contracts: OptionContract[], ctx: RouteContext = {}): Promise<Routed<OptionResult[]>> {
    return this.route("options.price", () => contracts.map(localOption), async (c) => (await c.optionsPrice({ contracts })).results, compareOptions, { points: contracts.length, ...ctx });
  }

  // ------------------------------------------------------------------ indicators
  indicator(id: string, params: Record<string, number>, series: Series, ctx: RouteContext = {}): Promise<Routed<Record<string, (number | null)[]>>> {
    return this.route(`indicator.${id}`, () => localIndicator(id, params, series), async (c) => (await c.calculate({ indicator: id, params, data: series })).outputs, compareSeries, { points: seriesPoints(series), ...ctx });
  }

  /**
   * Many indicators over many instruments in one call (4.1A.4.4): several indicators per instrument,
   * one indicator across instruments, or both. Identical items (same series and parameters) are computed
   * once; with a cache, results are reused across calls and the cache key carries the instrument, data
   * version, timeframe, source and scope. Items routed to the engine go in as few /v1/indicators/batch
   * requests as its limits allow; an engine failure falls back to TypeScript for those items only (and
   * says so); an item the engine rejects reports its error and no value.
   */
  async indicators(items: BatchItemIn[], ctx: RouteContext & { scope?: Scope } = {}): Promise<Map<string, BatchItemOut>> {
    const out = new Map<string, BatchItemOut>();
    const stamp = () => new Date(this.now()).toISOString();
    // 1. dedupe identical work: the identity holds everything the cache key does (instrument, data version,
    //    timeframe, source, freshness, indicator, parameters), so different calculations never share a result.
    const sigOf = (it: BatchItemIn) => stableJson([it.instrument, it.dataVersion ?? contentVersion(it.series), it.timeframe ?? null, (it.source ?? "unknown").toLowerCase(), it.freshness ?? "eod", it.id, it.params ?? {}]);
    const groups = new Map<string, BatchItemIn[]>();
    for (const it of items) {
      const sig = sigOf(it);
      (groups.get(sig) ?? groups.set(sig, []).get(sig)!).push(it);
    }
    const reps = [...groups.values()].map((g) => g[0]);
    const cacheKey = (it: BatchItemIn, engine: Source): CacheKey => ({
      op: `indicator.${it.id}`, instrument: it.instrument, dataVersion: it.dataVersion ?? contentVersion(it.series), timeframe: it.timeframe, params: it.params ?? {},
      engine, source: it.source ?? "unknown", scope: ctx.scope ?? "public", freshness: it.freshness ?? "eod",
    });
    const put = (rep: BatchItemIn, r: BatchItemOut) => {
      for (const it of groups.get(sigOf(rep))!) out.set(it.key, r);
    };
    // A key the cache refuses (broker data without a user scope) is computed but never cached.
    const cacheGet = (it: BatchItemIn, engine: Source) => {
      try {
        return this.cache?.get<Record<string, (number | null)[]>>(cacheKey(it, engine));
      } catch (e) {
        if (e instanceof CacheScopeError) return undefined;
        throw e;
      }
    };
    const cacheSet = (it: BatchItemIn, engine: Source, v: Record<string, (number | null)[]>) => {
      try {
        this.cache?.set(cacheKey(it, engine), v);
      } catch (e) {
        if (!(e instanceof CacheScopeError)) throw e;
      }
    };
    // 2. route each distinct item; serve cache hits
    const toEngine: BatchItemIn[] = [];
    const toShadow: BatchItemIn[] = [];
    const totalPoints = reps.reduce((a, it) => a + seriesPoints(it.series), 0);
    for (const it of reps) {
      // Locality is judged on the whole request (a chart redraw); the per-call limit per item (chunks split the rest).
      const d = this.decide(`indicator.${it.id}`, { ...ctx, points: ctx.interactive ? totalPoints : seriesPoints(it.series) });
      const engine: Source = d.engine;
      const hit = cacheGet(it, engine);
      if (hit) {
        put(it, { ok: true, value: hit.value, source: engine, decision: d.reason, cached: true, computedAt: hit.computedAt });
        // A cached TypeScript value is still compared in shadow mode (the engine is not cached here).
        if (d.shadow) toShadow.push(it);
        continue;
      }
      if (engine === "python") toEngine.push(it);
      else {
        const r = this.localItem(it, d.reason, stamp, (v) => cacheSet(it, "typescript", v));
        put(it, r);
        if (d.shadow && r.ok) toShadow.push(it);
      }
    }
    // 3. engine items in chunks within the engine's limits (items and output values)
    if (toEngine.length && this.client) {
      const chunks = this.chunk(toEngine);
      while (chunks.length) {
        const chunk = chunks.shift()!;
        // The circuit can open part-way through (earlier chunks failed): stop calling the engine and answer
        // the remaining items locally, labelled, instead of waiting on a timeout for each chunk.
        if (this.now() < this.openUntil) {
          for (const it of chunk) put(it, { ...this.localItem(it, "engine fallback", stamp, () => {}), fallback: "quant engine failing (circuit open); computed in TypeScript" });
          continue;
        }
        try {
          const r = await this.client.batch({ items: chunk.map((it) => ({ key: it.key, indicator: it.id, params: it.params ?? {}, data: it.series })) });
          this.ok();
          const byKey = new Map(r.results.map((x) => [x.key, x]));
          for (const it of chunk) {
            const x = byKey.get(it.key);
            if (x?.ok && x.result) {
              cacheSet(it, "python", x.result.outputs);
              put(it, { ok: true, value: x.result.outputs, source: "python", decision: `indicator.${it.id} approved for Python primary`, computedAt: stamp() });
            } else put(it, { ok: false, error: String((x?.error as { message?: string } | undefined)?.message ?? "no result from the engine"), source: "python", decision: "engine rejected the item" });
          }
        } catch (e) {
          // Still too large by the engine's own count (its outputs can differ from the estimate): split and retry.
          if (e instanceof QuantError && e.status === 413 && chunk.length > 1) {
            const half = Math.ceil(chunk.length / 2);
            chunks.unshift(chunk.slice(0, half), chunk.slice(half));
            continue;
          }
          if (!this.failed(e, "indicators.batch")) {
            for (const it of chunk) put(it, { ok: false, error: (e as Error).message, source: "python", decision: "engine rejected the batch" });
            continue;
          }
          const why = `quant engine unavailable (${(e as Error).message}); computed in TypeScript`;
          for (const it of chunk) put(it, { ...this.localItem(it, "engine fallback", stamp, () => {}), fallback: why });
        }
      }
    }
    // 4. shadow: the engine computes the same items; TypeScript values are kept, disagreements logged.
    if (toShadow.length && this.client) {
      const chunks = this.chunk(toShadow);
      while (chunks.length) {
        const chunk = chunks.shift()!;
        try {
          const r = await this.client.batch({ items: chunk.map((it) => ({ key: it.key, indicator: it.id, params: it.params ?? {}, data: it.series })) });
          this.ok();
          const byKey = new Map(r.results.map((x) => [x.key, x]));
          for (const it of chunk) {
            const mine = out.get(it.key);
            const x = byKey.get(it.key);
            if (!mine?.ok) continue;
            const cmp = x?.ok && x.result ? compareSeries(mine.value, x.result.outputs) : { compared: 0, maxDiff: Infinity };
            const agreed = cmp.maxDiff <= SHADOW_TOL;
            if (!agreed) this.log({ event: "shadow_mismatch", op: `indicator.${it.id}`, ...cmp, tolerance: SHADOW_TOL, engineError: x?.ok ? null : (x?.error ?? "no result") });
            put(it, { ...mine, shadow: { ...cmp, agreed } });
          }
        } catch (e) {
          if (e instanceof QuantError && e.status === 413 && chunk.length > 1) {
            const half = Math.ceil(chunk.length / 2);
            chunks.unshift(chunk.slice(0, half), chunk.slice(half));
            continue;
          }
          this.failed(e, "indicators.batch.shadow");
          break; // TypeScript values stand; no further shadow calls this batch
        }
      }
    }
    return out;
  }

  /** Splits engine-bound items within the engine's limits: 500 items, and output values (bars × outputs). */
  private chunk(items: BatchItemIn[]): BatchItemIn[][] {
    const limit = Math.min(this.policy.maxPointsPerCall, ENGINE_MAX_BATCH_POINTS);
    const chunks: BatchItemIn[][] = [];
    let cur: BatchItemIn[] = [], pts = 0;
    for (const it of items) {
      const p = outputPoints(it);
      if (cur.length && (cur.length >= ENGINE_MAX_BATCH || pts + p > limit)) {
        chunks.push(cur);
        cur = [];
        pts = 0;
      }
      cur.push(it);
      pts += p;
    }
    if (cur.length) chunks.push(cur);
    return chunks;
  }

  private localItem(it: BatchItemIn, reason: string, stamp: () => string, store: (v: Record<string, (number | null)[]>) => void): BatchItemOut {
    try {
      const v = localIndicator(it.id, it.params ?? {}, it.series);
      store(v);
      return { ok: true, value: v, source: "typescript", decision: reason, computedAt: stamp() };
    } catch (e) {
      return { ok: false, error: (e as Error).message, source: "typescript", decision: reason };
    }
  }
}

/** One item of a batch indicator request. `key` is the caller's id (unique per item). */
export type BatchItemIn = {
  key: string; id: string; params?: Record<string, number>; series: Series;
  /** Instrument id for caching and dedupe ("-" if none). */
  instrument: string;
  /** Data version (e.g. `${lastBarTime}:${bars}`); a content hash of the series when omitted. */
  dataVersion?: string;
  timeframe?: string;
  /** Market-data source ("eod", "dhan", …); broker sources are cached per user only. */
  source?: string;
  freshness?: Freshness;
};
export type BatchItemOut =
  | { ok: true; value: Record<string, (number | null)[]>; source: Source; decision: string; computedAt: string; cached?: boolean; fallback?: string; shadow?: { compared: number; maxDiff: number; agreed: boolean } }
  | { ok: false; error: string; source: Source; decision: string; fallback?: string };

/** The engine's default maximum items per /v1/indicators/batch request (QUANT_ENGINE_MAX_BATCH). */
const ENGINE_MAX_BATCH = 500;
/** The engine's default maximum output values per batch (QUANT_ENGINE_MAX_BATCH_POINTS). */
const ENGINE_MAX_BATCH_POINTS = 2_000_000;

/** Values the engine will return for an item: bars × the indicator's outputs (as the engine counts a batch). */
export function outputPoints(it: { id: string; series: Series }): number {
  const s = it.series;
  const bars = [s.close, s.high, s.low, s.open, s.volume, s.time, s.benchmark].find((a) => a != null)?.length ?? 0;
  return bars * Math.max(1, DEFS.get(it.id)?.outputs.length ?? 1);
}

/** Input size: values across the supplied columns. */
export function seriesPoints(s: Series): number {
  return [s.open, s.high, s.low, s.close, s.volume, s.benchmark].reduce((a, c) => a + (c?.length ?? 0), 0);
}

// ------------------------------------------------------------------ TypeScript implementations
const SECOND_ORDER_NOTE = "second-order Greeks need the quant engine";

/** The engine's rules for when an implied volatility exists (options.py implied_vol): a positive premium,
 *  time left, strictly inside the no-arbitrage bounds, and reproducible by a volatility in [1e-6, 10]. */
const IV_LOW = 1e-6, IV_HIGH = 10;
function ivAvailable(premium: number, model: string, c: OptionContract, T: number, r: number, q: number, priceAt: (sig: number) => number): boolean {
  if (!(Number.isFinite(premium) && premium > 0) || T <= 0) return false;
  const carry = model === "black76" ? r : q;
  const eq = Math.exp(-carry * T), er = Math.exp(-r * T), fwd = c.underlying * eq - c.strike * er;
  const [lo, hi] = c.right === "CE" ? [Math.max(0, fwd), c.underlying * eq] : [Math.max(0, -fwd), c.strike * er];
  if (premium <= lo || premium >= hi) return false;
  return priceAt(IV_LOW) - premium <= 0 && priceAt(IV_HIGH) - premium >= 0;
}

/** Implied volatility over the engine's full interval [1e-6, 10] (price is increasing in volatility;
 *  ivAvailable has checked the bracket). Bisection to an absolute width of 1e-14, as the engine's xtol. */
function solveIv(premium: number, priceAt: (sig: number) => number): number {
  let lo = IV_LOW, hi = IV_HIGH;
  for (let i = 0; i < 200 && hi - lo > 1e-14; i++) {
    const mid = (lo + hi) / 2;
    if (priceAt(mid) < premium) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function localOption(c: OptionContract): OptionResult {
  const model = c.model ?? "bsm";
  const T = c.days / 365, r = c.r ?? RISK_FREE_RATE, q = c.q ?? 0;
  const input = { ...c } as Record<string, unknown>;
  let sigma = c.sigma ?? null;
  const out: OptionResult = { input };
  if (c.premium != null) {
    const priceAt = (sig: number) => (model === "black76" ? black76Price(c.underlying, c.strike, T, r, sig, c.right) : bsPrice({ S: c.underlying, K: c.strike, T, r, q, sigma: sig, right: c.right }));
    const v = ivAvailable(c.premium, model, c, T, r, q, priceAt) ? solveIv(c.premium, priceAt) : NaN;
    out.impliedVol = Number.isFinite(v) ? v : null;
    if (!Number.isFinite(v)) out.note = "no implied volatility: premium outside the no-arbitrage bounds or no time value";
    sigma = sigma ?? (Number.isFinite(v) ? v : null);
  }
  if (sigma === null) return { ...out, error: "give sigma, or a premium with time value" };
  const g = model === "black76" ? black76Greeks(c.underlying, c.strike, T, r, sigma, c.right) : bsGreeks({ S: c.underlying, K: c.strike, T, r, q, sigma, right: c.right });
  const price = model === "black76" ? black76Price(c.underlying, c.strike, T, r, sigma, c.right) : bsPrice({ S: c.underlying, K: c.strike, T, r, q, sigma, right: c.right });
  const nan = Number.NaN;
  const greeks: GreeksOut = { ...g, vanna: nan, volga: nan, charm: nan, speed: nan, zomma: nan, color: nan, veta: nan };
  return { ...out, sigma, price, greeks, note: out.note ?? SECOND_ORDER_NOTE };
}

const DEFS: Map<string, IndicatorDefinition> = new Map([...BUILTIN_INDICATORS, ...NATIVE_INDICATORS].map((d) => [d.id, d as IndicatorDefinition]));

/** Engine API parameters (selects as option indices, booleans as 0/1) in the form SDK definitions take. */
function sdkParams(d: IndicatorDefinition, params: Record<string, number>): Record<string, unknown> {
  const out: Record<string, unknown> = Object.fromEntries(d.params.map((x) => [x.key, x.default]));
  for (const [k, v] of Object.entries(params)) {
    const sch = d.params.find((x) => x.key === k);
    if (sch?.type === "select" && typeof v === "number") {
      const opt = sch.options?.[v];
      if (opt === undefined) throw new QuantError(400, "bad_request", `'${k}' must be an option index from 0 to ${(sch.options?.length ?? 1) - 1}`, null);
      out[k] = opt;
    } else if (sch?.type === "boolean" && typeof v === "number") out[k] = v !== 0;
    else out[k] = v;
  }
  return out;
}

export function localIndicator(id: string, params: Record<string, number>, s: Series): Record<string, (number | null)[]> {
  const d = DEFS.get(id);
  if (!d) throw new QuantError(404, "not_found", `unknown indicator '${id}'`, null);
  const num = (a?: (number | null)[] | null) => (a ?? []).map((x) => (x === null || x === undefined ? NaN : x));
  // Length from the first supplied column, as the engine's Series.length() does (close is optional for
  // high/low- or volume-only indicators).
  const n = [s.close, s.high, s.low, s.open, s.volume, s.time, s.benchmark].find((a) => a != null)?.length ?? 0;
  const time0 = s.time ?? Array.from({ length: n }, (_, i) => i * 86400);
  const opt = (a?: (number | null)[] | null) => (a?.length ? num(a) : undefined);
  const cols: Record<string, number[] | undefined> = { open: opt(s.open), high: opt(s.high), low: opt(s.low), close: opt(s.close), volume: opt(s.volume), benchmark: opt(s.benchmark) };
  // Without closes, the SDK still needs a close column: the engine uses opens; otherwise placeholders
  // (indicators that don't require close never read it).
  cols.close ??= cols.open ?? new Array(n).fill(NaN);
  // The engine's missing-data policy: drop bars missing a required value, calculate on the rest
  // (recursions continue across the gap) and return null on the dropped bars.
  // A required column that wasn't supplied is an error, as in the engine: never substitute closes or zeros.
  const needs = INDICATOR_INPUTS[id] ?? d.inputs;
  for (const c of needs) {
    const given = c === "time" ? s.time : (s as Record<string, unknown>)[c];
    if (given == null) throw new QuantError(400, "invalid_request", `this indicator needs the '${c}' column`, null);
    // Prices must be positive and volume non-negative, as in the engine: returns and logs are undefined otherwise.
    const a = c === "time" ? undefined : cols[c];
    const i = a ? a.findIndex((v) => (c === "volume" ? v < 0 : v <= 0)) : -1;
    if (a && i >= 0) throw new QuantError(400, "invalid_request", `'${c}' must be ${c === "volume" ? "non-negative" : "positive"}; bar ${i} is ${a[i]} (use null for a missing value)`, null);
  }
  // Gaps: drop bars missing a required value, except the benchmark (its gaps stay inside rolling windows, as in the engine).
  const required = needs.filter((c) => c !== "time" && c !== "benchmark" && cols[c]);
  const keep: number[] = [];
  for (let i = 0; i < n; i++) if (required.every((c) => Number.isFinite(cols[c]![i]))) keep.push(i);
  const pick = (a: number[] | undefined) => (a && keep.length !== n ? keep.map((i) => a[i]) : a);
  const close = pick(cols.close)!;
  const time = keep.length !== n ? keep.map((i) => time0[i]) : time0;
  const col = (a: number[] | undefined) => pick(a) ?? close;
  const intraday = time.length > 1 && time[1] - time[0] < 86400;
  const r = d.calculate({ time, open: col(cols.open), high: col(cols.high), low: col(cols.low), close, volume: pick(cols.volume) ?? new Array(close.length).fill(0), intraday, benchmark: pick(cols.benchmark) }, sdkParams(d, params) as never);
  const fin = (x: number) => (Number.isFinite(x) ? x : null);
  return Object.fromEntries(Object.entries(r).map(([k, v]) => {
    const full: (number | null)[] = new Array(n).fill(null);
    keep.forEach((i, j) => (full[i] = fin(v[j])));
    return [k, full];
  }));
}

// ------------------------------------------------------------------ shadow comparisons
export function compareOptions(a: OptionResult[], b: OptionResult[]) {
  let compared = 0, maxDiff = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i], y = b[i], S = Number(x.input.underlying);
    // One side priced (or found an implied volatility) and the other didn't: that is a disagreement.
    const priced = (o: OptionResult) => o.price !== undefined && !!o.greeks;
    const hasIv = (o: OptionResult) => o.impliedVol != null && Number.isFinite(o.impliedVol);
    if (priced(x) !== priced(y) || hasIv(x) !== hasIv(y)) {
      compared++;
      maxDiff = Infinity;
      continue;
    }
    // Implied volatility is a returned analytic of its own (price and Greeks may come from a supplied sigma).
    // Compared as the price difference it implies (Δσ × vega, scaled like the price): where vega is ~0
    // (deep in or out of the money near expiry) many volatilities reproduce the premium and none is wrong.
    if (hasIv(x) && hasIv(y)) {
      compared++;
      const dv = Math.abs((x.impliedVol as number) - (y.impliedVol as number));
      const vegaPerUnit = 100 * Math.max(Math.abs(x.greeks?.vega ?? NaN), Math.abs(y.greeks?.vega ?? NaN));
      maxDiff = Math.max(maxDiff, Number.isFinite(vegaPerUnit) ? (dv * vegaPerUnit) / S : dv);
    }
    if (x.price === undefined || y.price === undefined || !x.greeks || !y.greeks) continue;
    const scaled: [number, number, number][] = [[x.price, y.price, S], [x.greeks.delta, y.greeks.delta, 1], [x.greeks.gamma, y.greeks.gamma, 1 / S], [x.greeks.theta, y.greeks.theta, S / 365], [x.greeks.vega, y.greeks.vega, S / 100], [x.greeks.rho, y.greeks.rho, S / 100]];
    for (const [u, v, sc] of scaled) {
      compared++;
      maxDiff = Math.max(maxDiff, Math.abs(u - v) / sc);
    }
  }
  return { compared, maxDiff };
}

export function compareSeries(a: Record<string, (number | null)[]>, b: Record<string, (number | null)[]>) {
  let compared = 0, maxDiff = 0;
  for (const k of Object.keys(a)) {
    const x = a[k], y = b[k];
    if (!y) {
      maxDiff = Infinity;
      continue;
    }
    const scale = median(x.filter((v): v is number => v !== null).map(Math.abs)) || 1;
    for (let i = 0; i < x.length; i++) {
      if (x[i] === null && y[i] === null) continue;
      compared++;
      maxDiff = x[i] === null || y[i] === null ? Infinity : Math.max(maxDiff, Math.abs((x[i] as number) - (y[i] as number)) / scale);
    }
  }
  return { compared, maxDiff };
}
const median = (v: number[]) => (v.length ? [...v].sort((p, q) => p - q)[Math.floor(v.length / 2)] : 0);

let shared: CalcRouter | null = null;
/** The process-wide router (its circuit breaker is shared across requests). */
export const router = () => (shared ??= CalcRouter.fromEnv());
