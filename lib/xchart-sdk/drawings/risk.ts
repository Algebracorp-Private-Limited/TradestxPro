/**
 * Monetary risk for the long/short position and price range tools (B.12). These are illustrations on a chart:
 * no order is placed, and nothing here connects to a broker.
 *
 * **Sizing.**
 * - An explicit `quantity` takes precedence.
 * - Otherwise: quantity = floor(accountSize × riskPercent / 100 / |entry − stop| / lotSize) × lotSize.
 * - `lotSize` defaults to 1 unit.
 *
 * **Money.**
 * - Risk = quantity × |entry − stop| + costs.
 * - Reward = quantity × |target − entry| − costs.
 * - `costs` is the round-trip cost of the whole position in account currency (brokerage, taxes, fees) entered by the
 *   user. It is never estimated.
 *
 * **Outcome on real bars** (`positionOutcome`).
 * - The entry is assumed filled at the entry price on the entry bar.
 * - Each later bar, up to the box end, is checked in order:
 *   - a bar whose range contains both levels is **ambiguous**: the bar's internal path is not known;
 *   - a bar that opens beyond a level (a gap) fills at its open, not at the level;
 *   - otherwise the level that is touched decides.
 * - With no exit, the position is open at the last loaded close, or pending if no bar after the entry is loaded.
 */
import type { OhlcvBar } from "./tools.ts";

export type Side = "long" | "short";
export type RiskSettings = { accountSize?: number; riskPercent?: number; quantity?: number; lotSize?: number; tickSize?: number; costs?: number };
export type Sizing = {
  quantity: number; lots: number; source: "quantity" | "risk" | "none";
  riskPerUnit: number; rewardPerUnit: number;
  moneyRisk: number; moneyReward: number; netRatio: number; notional: number;
  /** Money risk as % of the account (null without an account size). */
  accountRiskPct: number | null;
  riskTicks: number | null; rewardTicks: number | null;
};

export function positionSizing(side: Side, entry: number, stop: number, target: number, s: RiskSettings = {}): Sizing {
  const riskPerUnit = side === "long" ? entry - stop : stop - entry;
  const rewardPerUnit = side === "long" ? target - entry : entry - target;
  const lot = s.lotSize && s.lotSize > 0 ? s.lotSize : 1, costs = s.costs ?? 0;
  let quantity = 0, source: Sizing["source"] = "none";
  if (s.quantity !== undefined && s.quantity > 0) { quantity = s.quantity; source = "quantity"; }
  else if (s.accountSize && s.riskPercent && riskPerUnit > 0) {
    quantity = Math.floor((s.accountSize * s.riskPercent) / 100 / riskPerUnit / lot + 1e-9) * lot;
    source = "risk";
  }
  const moneyRisk = quantity * Math.max(0, riskPerUnit) + costs, moneyReward = quantity * rewardPerUnit - costs;
  const ticks = (x: number) => (s.tickSize && s.tickSize > 0 ? Math.round(x / s.tickSize) : null);
  return {
    quantity, lots: quantity / lot, source, riskPerUnit, rewardPerUnit, moneyRisk, moneyReward,
    netRatio: moneyRisk > 0 ? moneyReward / moneyRisk : NaN, notional: quantity * entry,
    accountRiskPct: s.accountSize ? (moneyRisk / s.accountSize) * 100 : null,
    riskTicks: ticks(Math.abs(riskPerUnit)), rewardTicks: ticks(Math.abs(rewardPerUnit)),
  };
}

export type PositionOutcome =
  | { status: "target" | "stop"; at: number; exit: number; gap: boolean }
  | { status: "ambiguous"; at: number }
  | { status: "open"; last: number; mark: number }
  | { status: "pending" };

/** Bars `bars[j]` have absolute index `from + j`. The entry bar is `e`; bars after `end` are ignored. */
export function positionOutcome(side: Side, entry: number, stop: number, target: number, e: number, end: number, from: number, bars: readonly OhlcvBar[]): PositionOutcome {
  const up = side === "long";
  let last = -1, mark = NaN;
  for (let j = 0; j < bars.length; j++) {
    const i = from + j;
    if (i <= e) continue;
    if (i > end) break;
    const b = bars[j];
    const gapStop = up ? b.o <= stop : b.o >= stop, gapTarget = up ? b.o >= target : b.o <= target;
    if (gapStop) return { status: "stop", at: i, exit: b.o, gap: b.o !== stop };
    if (gapTarget) return { status: "target", at: i, exit: b.o, gap: b.o !== target };
    const hitT = up ? b.h >= target : b.l <= target, hitS = up ? b.l <= stop : b.h >= stop;
    if (hitT && hitS) return { status: "ambiguous", at: i };
    if (hitS) return { status: "stop", at: i, exit: stop, gap: false };
    if (hitT) return { status: "target", at: i, exit: target, gap: false };
    last = i; mark = b.c;
  }
  return last >= 0 ? { status: "open", last, mark } : { status: "pending" };
}

/** Money result of an outcome for a sized position (costs included); null when ambiguous, pending or unsized. */
export function outcomePnl(side: Side, entry: number, o: PositionOutcome, z: Sizing, costs = 0): number | null {
  if (!z.quantity) return null;
  const px = o.status === "target" || o.status === "stop" ? o.exit : o.status === "open" ? o.mark : NaN;
  if (!Number.isFinite(px)) return null;
  return (side === "long" ? px - entry : entry - px) * z.quantity - costs;
}

export const fmtMoney = (x: number) => `${x < 0 ? "−" : ""}${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
