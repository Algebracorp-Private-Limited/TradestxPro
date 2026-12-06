// Futures analytics for the F&O underlying page, from the Python quant engine (engine-only).
// Nothing is computed locally: when the engine is off, slow or failing the page simply omits the panel.
import type { CalcRouter } from "./router.ts";
import { daysToExpiryAt, RISK_FREE_RATE } from "../options/conventions.ts";

/** Same risk-free rate as the option chain (lib/options/conventions.ts). */
export const RISK_FREE = RISK_FREE_RATE;

export type FuturesAnalytics = {
  basis: number; basisPct: number; state: string;
  annualisedCarryPctSimple: number; impliedCarryPctContinuous: number;
  fairValue: number | null; mispricing: number | null; mispricingPct: number | null; impliedDividendYieldPct: number | null;
  rollSpread: number | null; rollSpreadPct: number | null; rollCarryPctContinuous: number | null; rolloverPct: number | null;
};
export type FuturesPanel = { available: true; value: FuturesAnalytics; contracts: number; r: number } | { available: false; reason: string };
type Leg = { price: number; expiry: string; oi: number | null };

/** Calendar days to a contract's expiry at 15:30 IST (10:00 UTC). */
export function daysToExpiry(expiry: string, now: Date): number {
  return daysToExpiryAt(expiry, now);
}

export async function futuresAnalytics(router: CalcRouter | null, spot: number | null, legs: Leg[], now = new Date(), budgetMs = 3000): Promise<FuturesPanel | null> {
  if (!router || router.mode === "off") return null; // engine not enabled: no panel at all
  const live = legs
    .filter((l) => Number.isFinite(l.price) && l.price > 0 && daysToExpiry(l.expiry, now) > 0)
    .sort((a, b) => a.expiry.localeCompare(b.expiry))
    .slice(0, 3);
  if (!spot || !(spot > 0) || !live.length) return { available: false, reason: "needs live spot and futures prices (connect a broker)" };
  const leg = (l: Leg) => ({ price: l.price, days: daysToExpiry(l.expiry, now), oi: l.oi ?? null });
  const body = { spot, near: leg(live[0]), next: live[1] ? leg(live[1]) : null, far: live[2] ? leg(live[2]) : null, r: RISK_FREE, q: 0 };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<FuturesPanel>((res) => (timer = setTimeout(() => res({ available: false, reason: "the engine is starting up; refresh in a moment" }), budgetMs)));
  const call = router.engineOnly("futures.analytics", (c) => c.futures(body)).then((r): FuturesPanel =>
    r.available ? { available: true, value: r.value.result as unknown as FuturesAnalytics, contracts: live.length, r: RISK_FREE } : { available: false, reason: r.reason });
  return Promise.race([call, late]).finally(() => clearTimeout(timer));
}
