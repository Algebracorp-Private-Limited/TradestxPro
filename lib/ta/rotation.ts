/**
 * Relative rotation maths shared by the market brief, the cross-asset engine and XRotation (XA.06c consolidation).
 *
 * Original, documented formulas (no third-party rotation-chart formula or naming):
 * - strength: the instrument's return minus the benchmark's over a long window, in percentage points;
 * - momentum: the same excess return over a short window, minus the long window's excess scaled to the short window's
 *   length (short / long). Positive momentum means the instrument is gaining on the benchmark faster now than its
 *   own average pace over the long window; negative means it is fading.
 * The four states are descriptions of the past window, not forecasts.
 */

export type RotationState = "Strong, gaining" | "Strong, fading" | "Weak, gaining" | "Weak, fading";
export const ROTATION_STATES: readonly RotationState[] = ["Strong, gaining", "Strong, fading", "Weak, gaining", "Weak, fading"];

/** Excess return in percentage points (instrument minus benchmark), from closes at the window start and end. */
export function excessReturn(a0: number, a1: number, b0: number, b1: number): number | null {
  if (!(a0 > 0 && a1 > 0 && b0 > 0 && b1 > 0)) return null;
  return (a1 / a0 - b1 / b0) * 100;
}

/** The state from a long-window and a short-window relative reading (both in points; null when either is missing). */
export function rotationState(long: number | null, short: number | null): RotationState | null {
  if (long === null || short === null || !Number.isFinite(long) || !Number.isFinite(short)) return null;
  return long > 0 ? (short > 0 ? "Strong, gaining" : "Strong, fading") : short > 0 ? "Weak, gaining" : "Weak, fading";
}

/** Relative performance against a benchmark (points), null when either side is missing. */
export const relativeTo = (a: number | null | undefined, b: number | null | undefined): number | null =>
  a === null || a === undefined || b === null || b === undefined || !Number.isFinite(a) || !Number.isFinite(b) ? null : Math.round((a - b) * 100) / 100;

/**
 * Strength and momentum at index i of aligned closes (instrument a, benchmark b), using only closes up to i.
 * null when the long window does not fit.
 */
export function rotationPoint(a: readonly number[], b: readonly number[], i: number, long: number, short: number): { strength: number; momentum: number } | null {
  if (i - long < 0 || short <= 0 || short >= long) return null;
  const sL = excessReturn(a[i - long], a[i], b[i - long], b[i]);
  const sS = excessReturn(a[i - short], a[i], b[i - short], b[i]);
  if (sL === null || sS === null) return null;
  return { strength: sL, momentum: sS - sL * (short / long) };
}
