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
// Server-side only (the client carries the service token).

import { BUILTIN_INDICATORS } from "../xchart-sdk/indicators/builtins.ts";
import { NATIVE_INDICATORS } from "../xchart-sdk/indicators/native/index.ts";
import type { IndicatorDefinition } from "../xchart-sdk/indicators/types.ts";
import { bsGreeks, bsPrice } from "../options/bs.ts";
import { black76Greeks, black76Price } from "../intelligence/options/pricing.ts";
import { QuantClient, QuantError, quantConfigFromEnv, type GreeksOut, type OptionResult } from "./client.ts";
import { INDICATOR_INPUTS, type OptionContract, type Series } from "./types.gen.ts";

export type Mode = "off" | "shadow" | "primary";
export type Source = "typescript" | "python";
export type Routed<T> = { value: T; source: Source; fallback?: string; shadow?: { compared: number; maxDiff: number; agreed: boolean } };
export type Unavailable = { available: false; reason: string };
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
  constructor(client: QuantClient | null, mode: Mode, log: Log = defaultLog, now: () => number = Date.now) {
    this.client = client;
    this.mode = mode;
    this.log = log;
    this.now = now;
  }

  static fromEnv(env: Record<string, string | undefined> = process.env): CalcRouter {
    const cfg = quantConfigFromEnv(env);
    return new CalcRouter(cfg ? new QuantClient(cfg) : null, cfg ? quantMode(env) : "off");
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
  private async route<T>(op: string, local: () => T, remote: (c: QuantClient) => Promise<T>, diff: (a: T, b: T) => { compared: number; maxDiff: number }): Promise<Routed<T>> {
    if (!this.engineAvailable || !this.client) return { value: local(), source: "typescript" };
    if (this.mode === "shadow") {
      const mine = local();
      try {
        const theirs = await remote(this.client);
        this.ok();
        const d = diff(mine, theirs);
        const agreed = d.maxDiff <= SHADOW_TOL;
        if (!agreed) this.log({ event: "shadow_mismatch", op, ...d, tolerance: SHADOW_TOL });
        return { value: mine, source: "typescript", shadow: { ...d, agreed } };
      } catch (e) {
        this.failed(e, op);
        return { value: mine, source: "typescript" };
      }
    }
    try {
      const v = await remote(this.client);
      this.ok();
      return { value: v, source: "python" };
    } catch (e) {
      if (!this.failed(e, op)) throw e; // a request the engine rejected (bad input) is not retried locally
      return { value: local(), source: "typescript", fallback: `quant engine unavailable (${(e as Error).message}); computed in TypeScript` };
    }
  }

  /**
   * Shadow comparison for production call sites (4.1A.2.6): the caller already has its TypeScript answer;
   * the engine computes the same thing and the two are compared. Never changes what the caller shows.
   * Null unless the router is in shadow mode with the circuit closed.
   */
  async shadowCompare<T>(op: string, local: () => T, remote: (c: QuantClient) => Promise<T>, diff: (a: T, b: T) => { compared: number; maxDiff: number }): Promise<ShadowResult | null> {
    if (this.mode !== "shadow" || !this.engineAvailable || !this.client) return null;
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
  async engineOnly<T>(op: string, call: (c: QuantClient) => Promise<T>): Promise<({ available: true } & Routed<T>) | Unavailable> {
    if (!this.client || this.mode === "off") return { available: false, reason: "The Python quant engine is not configured (QUANT_ENGINE_URL / QUANT_ENGINE_TOKEN / QUANT_ENGINE_MODE)." };
    if (this.now() < this.openUntil) return { available: false, reason: "The quant engine is failing; paused for up to a minute." };
    try {
      const v = await call(this.client);
      this.ok();
      return { available: true, value: v, source: "python" };
    } catch (e) {
      this.failed(e, op);
      return { available: false, reason: (e as Error).message };
    }
  }

  // ------------------------------------------------------------------ options
  optionsPrice(contracts: OptionContract[]): Promise<Routed<OptionResult[]>> {
    return this.route("options.price", () => contracts.map(localOption), async (c) => (await c.optionsPrice({ contracts })).results, compareOptions);
  }

  // ------------------------------------------------------------------ indicators
  indicator(id: string, params: Record<string, number>, series: Series): Promise<Routed<Record<string, (number | null)[]>>> {
    return this.route(`indicator.${id}`, () => localIndicator(id, params, series), async (c) => (await c.calculate({ indicator: id, params, data: series })).outputs, compareSeries);
  }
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
  const T = c.days / 365, r = c.r ?? 0.065, q = c.q ?? 0;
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
