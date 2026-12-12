// Black-Scholes (European, continuous dividend yield q) pricing, Greeks and implied volatility.
// Pure functions, unit tested. Time T in years, rates and vol as decimals (0.065 = 6.5%).
import { yearsToExpiryAt } from "./conventions.ts";

export type Right = "CE" | "PE";

const SQRT2PI = Math.sqrt(2 * Math.PI);
export const pdf = (x: number) => Math.exp(-0.5 * x * x) / SQRT2PI;

/**
 * Standard normal CDF to double precision (Hart 1968, algorithm 5666, as given by G. West, "Better
 * approximations to cumulative normal functions", Wilmott 2005; absolute error ~1e-15). It replaced the
 * Abramowitz–Stegun 7.1.26 approximation (error up to 1.5e-7), which the cross-engine validation against
 * QuantLib flagged for cheap out-of-the-money options (Phase 4.1A.1.4).
 */
export function cdf(x: number): number {
  const z = Math.abs(x);
  let c: number;
  if (z > 37) c = 0;
  else {
    const e = Math.exp(-(z * z) / 2);
    if (z < 7.07106781186547) {
      let n = 3.52624965998911e-2 * z + 0.700383064443688;
      n = n * z + 6.37396220353165;
      n = n * z + 33.912866078383;
      n = n * z + 112.079291497871;
      n = n * z + 221.213596169931;
      n = n * z + 220.206867912376;
      let d = 8.83883476483184e-2 * z + 1.75566716318264;
      d = d * z + 16.064177579207;
      d = d * z + 86.7807322029461;
      d = d * z + 296.564248779674;
      d = d * z + 637.333633378831;
      d = d * z + 793.826512519948;
      d = d * z + 440.413735824752;
      c = (e * n) / d;
    } else {
      let b = z + 0.65;
      b = z + 4 / b;
      b = z + 3 / b;
      b = z + 2 / b;
      b = z + 1 / b;
      c = e / b / 2.506628274631;
    }
  }
  return x > 0 ? 1 - c : c;
}

export type BsInput = { S: number; K: number; T: number; r: number; sigma: number; q?: number; right: Right };

function d1d2({ S, K, T, r, sigma, q = 0 }: BsInput) {
  const st = sigma * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + (sigma * sigma) / 2) * T) / st;
  return { d1, d2: d1 - st };
}

export function bsPrice(i: BsInput): number {
  const { S, K, T, r, q = 0, right } = i;
  // At expiry the payoff; with zero volatility before expiry, the discounted forward intrinsic value.
  if (T <= 0) return Math.max(0, right === "CE" ? S - K : K - S);
  if (i.sigma <= 0) {
    const fwd = S * Math.exp(-q * T) - K * Math.exp(-r * T);
    return Math.max(0, right === "CE" ? fwd : -fwd);
  }
  const { d1, d2 } = d1d2(i);
  return right === "CE"
    ? S * Math.exp(-q * T) * cdf(d1) - K * Math.exp(-r * T) * cdf(d2)
    : K * Math.exp(-r * T) * cdf(-d2) - S * Math.exp(-q * T) * cdf(-d1);
}

export type Greeks = { delta: number; gamma: number; theta: number; vega: number; rho: number };

/** Greeks per market convention: theta per calendar day, vega and rho per 1 percentage point. */
export function bsGreeks(i: BsInput): Greeks {
  const { S, K, T, r, sigma, q = 0, right } = i;
  if (T <= 0) {
    const itm = right === "CE" ? S > K : S < K;
    return { delta: itm ? (right === "CE" ? 1 : -1) : 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
  }
  if (sigma <= 0) {
    // Zero volatility before expiry: the Greeks of the discounted forward intrinsic value (non-zero theta
    // and rho when in the money), matching the quant engine.
    const eq = Math.exp(-q * T), er = Math.exp(-r * T), fwd = S * eq - K * er;
    const itm = right === "CE" ? fwd > 0 : fwd < 0;
    if (!itm) return { delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
    const sign = right === "CE" ? 1 : -1;
    return { delta: sign * eq, gamma: 0, theta: (sign * (q * S * eq - r * K * er)) / 365, vega: 0, rho: (sign * K * T * er) / 100 };
  }
  const { d1, d2 } = d1d2(i);
  const sqT = Math.sqrt(T);
  const eq = Math.exp(-q * T);
  const er = Math.exp(-r * T);
  const gamma = (eq * pdf(d1)) / (S * sigma * sqT);
  const vega = (S * eq * pdf(d1) * sqT) / 100;
  if (right === "CE") {
    const theta = (-(S * eq * pdf(d1) * sigma) / (2 * sqT) - r * K * er * cdf(d2) + q * S * eq * cdf(d1)) / 365;
    return { delta: eq * cdf(d1), gamma, theta, vega, rho: (K * T * er * cdf(d2)) / 100 };
  }
  const theta = (-(S * eq * pdf(d1) * sigma) / (2 * sqT) + r * K * er * cdf(-d2) - q * S * eq * cdf(-d1)) / 365;
  return { delta: -eq * cdf(-d1), gamma, theta, vega, rho: (-K * T * er * cdf(-d2)) / 100 };
}

/**
 * Vanna and charm (BSM), with the quant engine's scaling (services/quant-engine/app/derivatives/options.py):
 * vanna = ∂delta/∂σ per vol point (÷ 100); charm = change of delta per calendar day that passes (−∂delta/∂T ÷ 365).
 * Both are 0 at expiry or with zero volatility (delta is then a step function of S).
 */
export function bsVannaCharm(i: BsInput): { vanna: number; charm: number } {
  const { T, r, sigma, q = 0, right } = i;
  if (T <= 0 || sigma <= 0) return { vanna: 0, charm: 0 };
  const { d1, d2 } = d1d2(i);
  const sqT = Math.sqrt(T), st = sigma * sqT, eq = Math.exp(-q * T), phi = pdf(d1);
  const n1 = right === "CE" ? cdf(d1) : cdf(d1) - 1;
  const dd1dT = (r - q + 0.5 * sigma * sigma) / st - d1 / (2 * T);
  const ddeltadT = -q * eq * n1 + eq * phi * dd1dT;
  return { vanna: (-eq * phi * d2 / sigma) / 100, charm: -ddeltadT / 365 };
}

/** Implied volatility by bisection to 1e-10 (robust for deep ITM/OTM). Returns NaN when the price is outside no-arbitrage bounds. */
export function impliedVol(price: number, i: Omit<BsInput, "sigma">): number {
  if (!(price > 0) || i.T <= 0) return NaN;
  const intrinsic = Math.max(0, i.right === "CE" ? i.S * Math.exp(-(i.q ?? 0) * i.T) - i.K * Math.exp(-i.r * i.T) : i.K * Math.exp(-i.r * i.T) - i.S * Math.exp(-(i.q ?? 0) * i.T));
  if (price < intrinsic - 1e-9) return NaN;
  let lo = 1e-4;
  let hi = 5;
  if (bsPrice({ ...i, sigma: hi }) < price) return NaN;
  for (let k = 0; k < 100; k++) {
    const mid = (lo + hi) / 2;
    if (bsPrice({ ...i, sigma: mid }) > price) hi = mid;
    else lo = mid;
    if (hi - lo < 1e-10) break;
  }
  return (lo + hi) / 2;
}

/** Years to expiry, assuming expiry at 15:30 IST on the expiry date. */
export function yearsToExpiry(expiryIso: string, now = new Date()): number {
  return yearsToExpiryAt(expiryIso, now);
}

export type ChainRow = { strike: number; ce?: { oi?: number | null; ltp?: number | null } | null; pe?: { oi?: number | null; ltp?: number | null } | null };

/** Put-call ratio by open interest. */
export function pcr(rows: ChainRow[]): number | null {
  let c = 0;
  let p = 0;
  for (const r of rows) {
    c += r.ce?.oi ?? 0;
    p += r.pe?.oi ?? 0;
  }
  return c > 0 ? p / c : null;
}

/** Max pain: the expiry price at which total intrinsic value paid to option holders is smallest. */
export function maxPain(rows: ChainRow[]): number | null {
  const strikes = rows.map((r) => r.strike);
  if (!strikes.length || !rows.some((r) => (r.ce?.oi ?? 0) + (r.pe?.oi ?? 0) > 0)) return null;
  let best = strikes[0];
  let bestPain = Infinity;
  for (const s of strikes) {
    let pain = 0;
    for (const r of rows) {
      pain += Math.max(0, s - r.strike) * (r.ce?.oi ?? 0);
      pain += Math.max(0, r.strike - s) * (r.pe?.oi ?? 0);
    }
    if (pain < bestPain) {
      bestPain = pain;
      best = s;
    }
  }
  return best;
}

/** Strike closest to spot. */
export function atmStrike(strikes: number[], spot: number): number | null {
  if (!strikes.length || !Number.isFinite(spot)) return null;
  return strikes.reduce((a, b) => (Math.abs(b - spot) < Math.abs(a - spot) ? b : a));
}
