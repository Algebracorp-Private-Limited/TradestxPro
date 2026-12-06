// Calculation cache (4.1A.4.3): results of deterministic calculations, keyed by everything that can change
// the answer. Server-side, in-process (one per server instance; a cold instance simply recomputes).
//
// Safety rules:
//   * The key holds the instrument, the data version (e.g. the last bar's time and count), timeframe,
//     parameters, engine and engine version, model version, market-data source and the entitlement scope.
//     A changed input is a different key, so an old result is never served for new data.
//   * Results derived from a user's private broker feed are scoped to that user: such a key without a
//     user scope is refused, so one user's broker data can never be served to another.
//   * Live inputs get a short lifetime (QUANT_CACHE_LIVE_TTL_MS, default 2 s); a served entry always carries
//     `cached: true` and its `computedAt`, so a cached figure is never presented as freshly computed live data.
//   * Failures are not cached. Identical concurrent requests share one computation (in-flight suppression).
//   * Hit, miss, shared-in-flight and eviction counts are kept for monitoring (stats()).

import { createHash } from "node:crypto";

export type Freshness = "live" | "intraday" | "eod" | "static";
export type Scope = "public" | `user:${string}`;

export type CacheKey = {
  /** Calculation id, e.g. "indicator.rsi" or "options.price". */
  op: string;
  /** Instrument id (e.g. "NSE:TCS"); "-" for inputs not tied to one instrument. */
  instrument: string;
  /** Changes whenever the input data changes (last bar time + bar count, a quote timestamp, or a content hash). */
  dataVersion: string;
  timeframe?: string;
  params?: unknown;
  /** "typescript" or "python". */
  engine: string;
  engineVersion?: string;
  modelVersion?: string;
  /** Market-data source, e.g. "eod", "dhan", "kite". Broker sources are private to a user. */
  source: string;
  scope: Scope;
  freshness: Freshness;
  /** For calculations that depend on the clock (time to expiry, session state): the as-of time, rounded by the caller. */
  asOf?: string | number;
};

export type Cached<T> = { value: T; cached: boolean; computedAt: string; ageMs: number };

export type CacheStats = { entries: number; hits: number; misses: number; sharedInFlight: number; evictions: number; invalidations: number; refusedUnscoped: number; hitRate: number | null };

/** Market-data sources that are a user's own broker feed (licensed to that user only). */
export const PRIVATE_SOURCES = new Set(["dhan", "kite", "zerodha", "upstox", "angel", "fyers", "broker"]);

const TTL_DEFAULT: Record<Freshness, number> = { live: 2_000, intraday: 60_000, eod: 6 * 3600_000, static: 24 * 3600_000 };

/** Stable JSON: object keys sorted, so equal parameters give equal keys whatever their order. */
export function stableJson(v: unknown): string {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") {
    if (typeof v === "number" && !Number.isFinite(v)) return JSON.stringify(String(v));
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(",")}}`;
}

/** Short content hash for data versions of inputs that carry no natural version (a series, a chain). */
export function contentVersion(v: unknown): string {
  return createHash("sha256").update(stableJson(v)).digest("base64url").slice(0, 22);
}

export class CacheScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CacheScopeError";
  }
}

type Entry = { value: unknown; computedAt: number; expires: number; key: CacheKey };

export class CalcCache {
  private readonly map = new Map<string, Entry>();
  private readonly inflight = new Map<string, Promise<{ value: unknown; computedAt: number }>>();
  private readonly max: number;
  private readonly ttl: Record<Freshness, number>;
  private readonly now: () => number;
  private s = { hits: 0, misses: 0, sharedInFlight: 0, evictions: 0, invalidations: 0, refusedUnscoped: 0 };

  constructor(opts: { maxEntries?: number; ttlMs?: Partial<Record<Freshness, number>>; now?: () => number } = {}) {
    this.max = opts.maxEntries ?? 5_000;
    this.ttl = { ...TTL_DEFAULT, ...opts.ttlMs };
    this.now = opts.now ?? Date.now;
  }

  static fromEnv(env: Record<string, string | undefined> = process.env): CalcCache {
    const n = (k: string) => {
      const v = Number(env[k]);
      return Number.isFinite(v) && v >= 0 ? v : undefined;
    };
    const ttlMs: Partial<Record<Freshness, number>> = {};
    const live = n("QUANT_CACHE_LIVE_TTL_MS");
    if (live !== undefined) ttlMs.live = Math.min(live, 10_000); // never more than 10 s for live inputs
    return new CalcCache({ maxEntries: n("QUANT_CACHE_MAX_ENTRIES"), ttlMs });
  }

  /** The key string. Throws CacheScopeError for a private (broker) source without a user scope. */
  keyOf(k: CacheKey): string {
    if (PRIVATE_SOURCES.has(k.source.toLowerCase()) && !k.scope.startsWith("user:")) {
      this.s.refusedUnscoped++;
      throw new CacheScopeError(`results from the private source '${k.source}' must be cached per user`);
    }
    if (k.scope.startsWith("user:") && k.scope.length <= 5) throw new CacheScopeError("a user scope needs a user id");
    return stableJson([k.op, k.instrument, k.dataVersion, k.timeframe ?? null, k.params ?? null, k.engine, k.engineVersion ?? null, k.modelVersion ?? null, k.source.toLowerCase(), k.scope, k.freshness, k.asOf ?? null]);
  }

  /** A fresh cached value, or undefined (counted as a hit or a miss). */
  get<T>(k: CacheKey): Cached<T> | undefined {
    const r = this.peek<T>(k);
    if (r) this.s.hits++;
    else this.s.misses++;
    return r;
  }

  private peek<T>(k: CacheKey): Cached<T> | undefined {
    const key = this.keyOf(k);
    const e = this.map.get(key);
    const t = this.now();
    if (!e) return undefined;
    if (t >= e.expires) {
      this.map.delete(key);
      return undefined;
    }
    // LRU: move to the end
    this.map.delete(key);
    this.map.set(key, e);
    return { value: e.value as T, cached: true, computedAt: new Date(e.computedAt).toISOString(), ageMs: t - e.computedAt };
  }

  set(k: CacheKey, value: unknown, computedAt = this.now(), ttlMs?: number): void {
    const key = this.keyOf(k);
    const ttl = Math.min(ttlMs ?? this.ttl[k.freshness], k.freshness === "live" ? this.ttl.live : Infinity);
    if (!(ttl > 0)) return;
    this.map.delete(key);
    this.map.set(key, { value, computedAt, expires: computedAt + ttl, key: k });
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value as string;
      this.map.delete(oldest);
      this.s.evictions++;
    }
  }

  /**
   * The cached value, or compute it once: concurrent callers with the same key share one computation.
   * A computation that throws is not cached (the next call tries again).
   */
  async getOrCompute<T>(k: CacheKey, compute: () => Promise<T> | T, opts: { ttlMs?: number; cacheIf?: (v: T) => boolean } = {}): Promise<Cached<T>> {
    const hit = this.peek<T>(k);
    if (hit) {
      this.s.hits++;
      return hit;
    }
    const key = this.keyOf(k);
    const pending = this.inflight.get(key);
    if (pending) {
      this.s.sharedInFlight++;
      const r = await pending;
      return { value: r.value as T, cached: true, computedAt: new Date(r.computedAt).toISOString(), ageMs: this.now() - r.computedAt };
    }
    this.s.misses++;
    const p = (async () => {
      const value = await compute();
      const computedAt = this.now();
      if (!opts.cacheIf || opts.cacheIf(value)) this.set(k, value, computedAt, opts.ttlMs);
      return { value: value as unknown, computedAt };
    })();
    this.inflight.set(key, p);
    try {
      const r = await p;
      return { value: r.value as T, cached: false, computedAt: new Date(r.computedAt).toISOString(), ageMs: 0 };
    } finally {
      this.inflight.delete(key);
    }
  }

  /** Drops every entry for an instrument (e.g. on a corporate action or a corrected bar), or matching a predicate. */
  invalidate(match: string | ((k: CacheKey) => boolean)): number {
    const f = typeof match === "string" ? (k: CacheKey) => k.instrument === match : match;
    let n = 0;
    for (const [key, e] of this.map) {
      if (f(e.key)) {
        this.map.delete(key);
        n++;
      }
    }
    this.s.invalidations += n;
    return n;
  }

  /** Drops entries for an instrument computed from any data version other than the current one. */
  invalidateStale(instrument: string, currentDataVersion: string): number {
    return this.invalidate((k) => k.instrument === instrument && k.dataVersion !== currentDataVersion);
  }

  clear() {
    this.map.clear();
  }

  stats(): CacheStats {
    const looked = this.s.hits + this.s.misses + this.s.sharedInFlight;
    return { entries: this.map.size, ...this.s, hitRate: looked ? (this.s.hits + this.s.sharedInFlight) / looked : null };
  }
}

let shared: CalcCache | null = null;
/** The process-wide calculation cache. */
export const calcCache = () => (shared ??= CalcCache.fromEnv());
