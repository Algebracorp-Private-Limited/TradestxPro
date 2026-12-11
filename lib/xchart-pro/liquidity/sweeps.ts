/**
 * Stop-run sweeps from OHLCV bars (B.41).
 *
 * A sweep is price trading beyond a prior extreme — the highest high (or lowest low) of the previous `lookback`
 * bars — and closing back inside it within `confirmBars` bars. Resting stop orders often sit beyond such extremes,
 * but bars cannot show them: the presence of stops is NOT observed, and a sweep is not proof that any were run.
 *
 * Causality: the reference level uses only bars before the sweep bar; ATR and relative volume use only bars before
 * it; an event is known at `confirmIndex` (the bar whose close came back inside). Nothing is repainted.
 *
 * Historical outcome (study only, not a signal): over the `outcomeBars` bars after confirmation, did price move one
 * ATR back away from the level ("followed-through") before trading beyond the sweep extreme ("re-broken")? Bars where
 * both happen are "ambiguous" (bar order inside a bar is unknown). Outcomes are null until the window has closed.
 * The counts are frequencies in this sample, not probabilities.
 */
import { windowAtr, type CBar } from "../analytics/channel.ts";

export const SWEEPS_VERSION = "xliquidity-sweeps-1";

export type SweepOptions = { lookback?: number; confirmBars?: number; atrN?: number; volN?: number; minPenAtr?: number; outcomeBars?: number };
export type SweepOutcome = "followed-through" | "re-broken" | "ambiguous" | "neither";
export type Sweep = {
  kind: "high-sweep" | "low-sweep";
  /** Bar that set the prior extreme. */
  levelIndex: number;
  /** First bar that traded beyond the level. */
  sweepIndex: number;
  /** Bar whose close came back inside: the event is known here. */
  confirmIndex: number;
  level: number;
  extreme: number;
  penetration: number;
  /** Penetration in ATRs (ATR of the bar before the sweep); null during ATR warm-up. */
  penAtr: number | null;
  /** Sweep-bar volume ÷ mean of the previous `volN` bars; null without volume. */
  volRatio: number | null;
  outcome: SweepOutcome | null;
  outcomeIndex: number | null;
};
export type SweepSummary = {
  version: typeof SWEEPS_VERSION;
  sweeps: Sweep[];
  counts: { high: number; low: number };
  outcomes: Record<SweepOutcome, number> & { pending: number };
  options: Required<SweepOptions>;
  label: string;
};

const DEFAULTS: Required<SweepOptions> = { lookback: 20, confirmBars: 2, atrN: 14, volN: 20, minPenAtr: 0, outcomeBars: 10 };

export function stopRunSweeps(bars: readonly CBar[], opts: SweepOptions = {}): SweepSummary {
  const o = { ...DEFAULTS, ...opts };
  if (!(o.lookback >= 2) || !(o.confirmBars >= 1) || !(o.outcomeBars >= 1)) throw new Error("stopRunSweeps: invalid options");
  const n = bars.length;
  const atr = windowAtr(bars, o.atrN);
  const sweeps: Sweep[] = [];
  const busyUntil = { high: -1, low: -1 };

  for (let i = o.lookback; i < n; i++) {
    for (const kind of ["high-sweep", "low-sweep"] as const) {
      const hi = kind === "high-sweep";
      if (i <= busyUntil[hi ? "high" : "low"]) continue;
      // Prior extreme over bars [i - lookback, i - 1].
      let li = i - o.lookback;
      for (let j = i - o.lookback + 1; j < i; j++) if (hi ? bars[j].h >= bars[li].h : bars[j].l <= bars[li].l) li = j;
      const level = hi ? bars[li].h : bars[li].l;
      if (!(hi ? bars[i].h > level : bars[i].l < level)) continue;
      // Confirmation: a close back inside within confirmBars bars (bars must exist; no look-ahead past n − 1).
      let ci = -1, extreme = hi ? bars[i].h : bars[i].l;
      for (let j = i; j < Math.min(n, i + o.confirmBars); j++) {
        extreme = hi ? Math.max(extreme, bars[j].h) : Math.min(extreme, bars[j].l);
        if (hi ? bars[j].c < level : bars[j].c > level) { ci = j; break; }
      }
      if (ci < 0) { busyUntil[hi ? "high" : "low"] = Math.min(n - 1, i + o.confirmBars - 1); continue; }
      const a = i > 0 ? atr[i - 1] : NaN;
      const penetration = Math.abs(extreme - level);
      const penAtr = Number.isFinite(a) && a > 0 ? penetration / a : null;
      if (o.minPenAtr > 0 && (penAtr === null || penAtr < o.minPenAtr)) continue;
      let vs = 0, vn = 0;
      for (let j = Math.max(0, i - o.volN); j < i; j++) if (Number.isFinite(bars[j].v)) { vs += bars[j].v!; vn++; }
      const volRatio = vn && vs > 0 && Number.isFinite(bars[i].v) ? bars[i].v! / (vs / vn) : null;

      let outcome: SweepOutcome | null = null, outcomeIndex: number | null = null;
      if (ci + o.outcomeBars < n && Number.isFinite(a)) {
        outcome = "neither";
        for (let k = ci + 1; k <= ci + o.outcomeBars; k++) {
          const rebroken = hi ? bars[k].h > extreme : bars[k].l < extreme;
          const followed = hi ? bars[k].l <= level - a : bars[k].h >= level + a;
          if (rebroken || followed) { outcome = rebroken && followed ? "ambiguous" : rebroken ? "re-broken" : "followed-through"; outcomeIndex = k; break; }
        }
      }
      sweeps.push({ kind, levelIndex: li, sweepIndex: i, confirmIndex: ci, level, extreme, penetration, penAtr, volRatio, outcome, outcomeIndex });
      busyUntil[hi ? "high" : "low"] = ci;
    }
  }
  sweeps.sort((x, y) => x.confirmIndex - y.confirmIndex || x.sweepIndex - y.sweepIndex);
  const outcomes = { "followed-through": 0, "re-broken": 0, ambiguous: 0, neither: 0, pending: 0 };
  for (const s of sweeps) outcomes[s.outcome ?? "pending"]++;
  return {
    version: SWEEPS_VERSION,
    sweeps,
    counts: { high: sweeps.filter((s) => s.kind === "high-sweep").length, low: sweeps.filter((s) => s.kind === "low-sweep").length },
    outcomes,
    options: o,
    label: "Price traded beyond a prior extreme and closed back inside. Stops may rest beyond such levels; bars do not show them.",
  };
}
