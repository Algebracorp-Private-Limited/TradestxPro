/**
 * XGamma levels (B.44): gamma walls, the gamma flip and the modelled gamma regime of one expiry.
 *
 * Definitions (all MODELLED from public open interest; none is anyone's actual position):
 *   - Call wall / put wall: the strike with the largest call (put) gamma exposure Γ·OI·S²·1% (B.42). These do not
 *     depend on a sign assumption. The strikes with the largest observed call and put OI are shown beside them.
 *   - Gamma flip: a spot price at which the TOTAL gamma exposure under a stated sign scenario changes sign, found by
 *     re-pricing every contract's gamma at hypothetical spot prices (its own IV, same time to expiry) on a grid over
 *     spot ± rangePct and refining each sign change by bisection. The primary flip is the crossing nearest to spot;
 *     all crossings in range are reported. Unsigned exposure is positive everywhere, so it has no flip.
 *   - Uncertainty: the flip re-computed with every IV scaled by (1 ± ivShift) and under every other signed scenario.
 *     The band is the range of those flips. A flip that moves a lot under these changes is not a robust level.
 *   - Regime: the sign of the scenario's total at the current spot, or "near flip" when spot lies inside the band
 *     or within nearPct of the flip. It describes the model only: positive or negative gamma says nothing about
 *     direction.
 */
import type { GammaLevels } from "../contracts/xgamma.ts";
import type { Result } from "../contracts/provenance.ts";
import { ok, unavailable } from "../contracts/provenance.ts";
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import { gammaExposure, modelEvaluator, SIGN_SCENARIOS, type GammaChain, type GexSign } from "./exposure.ts";

export const XGAMMA_LEVELS_VERSION = "xgamma-levels-1";

export type Wall = { strike: number; value: number; share: number; distancePct: number };
export type Regime = "positive" | "negative" | "near-flip" | "undefined";
export type LevelsOpts = { sign: GexSign; rangePct?: number; steps?: number; ivShift?: number; nearPct?: number };
export type GammaLevelsResult = {
  version: typeof XGAMMA_LEVELS_VERSION;
  levels: GammaLevels;
  spot: number;
  walls: { call: Wall | null; put: Wall | null; callOi: { strike: number; oi: number } | null; putOi: { strike: number; oi: number } | null };
  flip: {
    value: number | null;
    crossings: number[];
    band: [number, number] | null;
    ivLow: number | null;
    ivHigh: number | null;
    byScenario: { id: string; label: string; flip: number | null }[];
    reason: string | null;
  };
  regime: { state: Regime; totalAtSpot: number | null; text: string };
  sign: GexSign;
  rangePct: number;
  ivShift: number;
  excluded: number;
};

/** All zero crossings of f on [lo, hi]: a grid of `steps` points, each sign change refined by bisection. */
export function crossings(f: (x: number) => number, lo: number, hi: number, steps: number): number[] {
  const out: number[] = [];
  let x0 = lo, y0 = f(lo);
  if (y0 === 0) out.push(lo);
  for (let k = 1; k < steps; k++) {
    const x1 = lo + ((hi - lo) * k) / (steps - 1), y1 = f(x1);
    if (y1 === 0) out.push(x1);
    else if (y0 !== 0 && Math.sign(y0) !== Math.sign(y1)) {
      let a = x0, b = x1, fa = y0;
      for (let i = 0; i < 60 && b - a > 1e-9 * Math.max(1, Math.abs(a)); i++) {
        const m = (a + b) / 2, fm = f(m);
        if (fm === 0) { a = b = m; break; }
        if (Math.sign(fm) === Math.sign(fa)) { a = m; fa = fm; } else b = m;
      }
      out.push((a + b) / 2);
    }
    x0 = x1; y0 = y1;
  }
  return out;
}

const nearest = (xs: number[], s: number) => (xs.length ? xs.reduce((b, x) => (Math.abs(x - s) < Math.abs(b - s) ? x : b)) : null);

export function gammaLevels(c: GammaChain, o: LevelsOpts): Result<GammaLevelsResult> {
  const sign = o.sign, range = o.rangePct ?? 15, steps = Math.max(11, Math.round(o.steps ?? 241)), ivShift = o.ivShift ?? 0.15, nearPct = o.nearPct ?? 0.5;
  const g = gammaExposure(c);
  if (g.status !== "ok") return unavailable(g.missing, "B.44", g.reason);
  const S = g.value.spot;
  // Walls: unsigned call and put exposure (independent of the sign scenario), and the observed OI maxima.
  const wall = (xs: { strike: number; value: number }[], tot: number): Wall | null => {
    const best = xs.reduce<{ strike: number; value: number } | null>((b, x) => (x.value > 0 && (!b || x.value > b.value) ? x : b), null);
    return best ? { strike: best.strike, value: best.value, share: tot > 0 ? best.value / tot : 0, distancePct: ((best.strike - S) / S) * 100 } : null;
  };
  const oiMax = (side: "ce" | "pe") => c.rows.reduce<{ strike: number; oi: number } | null>((b, r) => {
    const oi = r[side]?.oi;
    return typeof oi === "number" && oi > 0 && (!b || oi > b.oi) ? { strike: r.strike, oi } : b;
  }, null);
  const walls = { call: wall(g.value.call, g.value.callTotal), put: wall(g.value.put, g.value.putTotal), callOi: oiMax("ce"), putOi: oiMax("pe") };

  const lo = S * (1 - range / 100), hi = S * (1 + range / 100);
  const flipUnder = (sg: GexSign, ivScale = 1): { primary: number | null; all: number[]; atSpot: number | null; excluded: number } => {
    const ev = modelEvaluator(c, "gamma", sg);
    if (ev.status !== "ok") return { primary: null, all: [], atSpot: null, excluded: 0 };
    const all = crossings((x) => ev.value.at(x, ivScale), lo, hi, steps);
    return { primary: nearest(all, S), all, atSpot: ev.value.at(S, ivScale), excluded: ev.value.excluded };
  };

  const signed = sign.assumption !== "unsigned";
  const main = flipUnder(sign);
  const byScenario = SIGN_SCENARIOS.filter((s) => s.id !== "unsigned").map((s) => ({ id: s.id, label: s.label, flip: flipUnder(s.sign).primary }));
  let flip: GammaLevelsResult["flip"];
  let regime: GammaLevelsResult["regime"];
  if (!signed) {
    flip = { value: null, crossings: [], band: null, ivLow: null, ivHigh: null, byScenario, reason: "Unsigned exposure is positive at every spot, so it has no flip; choose a sign scenario." };
    regime = { state: "undefined", totalAtSpot: main.atSpot, text: "No regime without a sign scenario: unsigned exposure measures size, not sign." };
  } else {
    const ivLow = flipUnder(sign, 1 - ivShift).primary, ivHigh = flipUnder(sign, 1 + ivShift).primary;
    const pool = [main.primary, ivLow, ivHigh].filter((x): x is number => x !== null);
    const band: [number, number] | null = pool.length ? [Math.min(...pool), Math.max(...pool)] : null;
    flip = {
      value: main.primary, crossings: main.all, band, ivLow, ivHigh, byScenario,
      reason: main.primary === null ? `No sign change of the scenario's total within spot ±${range}%.` : null,
    };
    const near = main.primary !== null && ((band && S >= band[0] && S <= band[1]) || (Math.abs(S - main.primary) / S) * 100 <= nearPct);
    const v = main.atSpot ?? 0;
    const state: Regime = near ? "near-flip" : v > 0 ? "positive" : v < 0 ? "negative" : "near-flip";
    const text = state === "near-flip"
      ? "Spot is at or inside the flip's uncertainty band: the model's sign at spot is not robust to IV or small spot changes."
      : state === "positive"
        ? "Modelled gamma at spot is positive under this scenario: in the model, the assumed opposite side would hedge by trading against price moves. A model of one hypothetical side, not observed behaviour; it says nothing about direction."
        : "Modelled gamma at spot is negative under this scenario: in the model, the assumed opposite side would hedge by trading with price moves. A model of one hypothetical side, not observed behaviour; it says nothing about direction.";
    regime = { state, totalAtSpot: main.atSpot, text };
  }
  const levels: GammaLevels = {
    flip: flip.value, callWall: walls.call?.strike ?? null, putWall: walls.put?.strike ?? null,
    method: `Walls: largest call/put Γ·OI·S²·1% strike (unsigned). Flip: zero of the scenario's total gamma exposure re-priced over spot ±${range}% (${steps}-point grid, bisection), nearest to spot; band from IV ×(1 ± ${ivShift}). Modelled from public OI.`,
  };
  return ok({ version: XGAMMA_LEVELS_VERSION, levels, spot: S, walls, flip, regime, sign, rangePct: range, ivShift, excluded: main.excluded });
}

/** Horizontal-line drawings of the levels at `time`, each labelled as modelled with its chain date (for pinning). */
export function levelDrawings(r: GammaLevelsResult, time: number, asOf: string): DrawingSpec[] {
  const color = "#8B5CF6", out: DrawingSpec[] = [];
  const line = (price: number, text: string, lineStyle: "dashed" | "solid" | "dotted") => out.push({ type: "horizontal-line", points: [{ time, price }], style: { color, lineStyle }, text });
  if (r.walls.call) line(r.walls.call.strike, `Call wall ${r.walls.call.strike} (modelled, ${asOf})`, "dashed");
  if (r.walls.put) line(r.walls.put.strike, `Put wall ${r.walls.put.strike} (modelled, ${asOf})`, "dashed");
  if (r.flip.value !== null) line(+r.flip.value.toFixed(2), `Gamma flip ${r.flip.value.toFixed(2)} (scenario, modelled, ${asOf})`, "solid");
  return out;
}
