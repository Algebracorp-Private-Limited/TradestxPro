/**
 * Advanced exposure profiles (B.46), built on the B.42/B.43 model (`modelEvaluator`, `greekExposure`):
 *
 * - **Spot × IV surface:** the model total of one Greek's exposure on a grid of hypothetical spot prices (±range)
 *   and IV multipliers applied to every contract, time to expiry fixed. For signed views each IV row's zero
 *   crossings are listed (the B.44 flip at that IV). A sensitivity of the model, not a forecast.
 * - **Cumulative by strike:** the running sum of per-strike exposure from the lowest strike upward, the strike where
 *   the running sum changes sign (signed views), and the exposure-weighted median strike (where the running sum of
 *   |exposure| reaches half its total). Descriptive statistics of the modelled distribution.
 *
 * Like every XGamma output these are modelled from public OI under a stated sign assumption. They are not anyone's
 * actual positions and carry no directional meaning.
 */
import { greekExposure, modelEvaluator, type GammaChain, type GexSign, type GreekKind } from "./exposure.ts";
import { crossings } from "./levels.ts";

export const EXPOSURE_PROFILES_VERSION = "xgamma-profiles-1";
export const DEFAULT_IV_SCALES = [0.7, 0.85, 1, 1.15, 1.3];
type Result<T> = { status: "ok"; value: T } | { status: "unavailable"; reason: string };

export type ExposureSurface = {
  version: string; kind: GreekKind; spot: number; rangePct: number;
  spots: number[]; ivScales: number[];
  /** values[ivIndex][spotIndex] */
  values: number[][];
  /** Zero crossings of the total along spot, per IV row (empty when the total keeps one sign). */
  zeros: number[][];
  min: number; max: number; excluded: number; contracts: number; T: number;
};

export function exposureSurface(c: GammaChain, kind: GreekKind, sign: GexSign = { assumption: "unsigned" }, o: { rangePct?: number; spotSteps?: number; ivScales?: number[] } = {}): Result<ExposureSurface> {
  const rangePct = o.rangePct ?? 10, n = Math.max(3, Math.round(o.spotSteps ?? 21));
  const ivScales = (o.ivScales ?? DEFAULT_IV_SCALES).filter((x) => Number.isFinite(x) && x > 0);
  if (!ivScales.length) return { status: "unavailable", reason: "No valid IV multipliers." };
  const ev = modelEvaluator(c, kind, sign);
  if (ev.status !== "ok") return { status: "unavailable", reason: ev.reason };
  const S0 = c.spot!, lo = S0 * (1 - rangePct / 100), hi = S0 * (1 + rangePct / 100);
  const spots = Array.from({ length: n }, (_, k) => lo + ((hi - lo) * k) / (n - 1));
  const values = ivScales.map((m) => spots.map((S) => ev.value.at(S, m)));
  const zeros = ivScales.map((m) => crossings((S) => ev.value.at(S, m), lo, hi, 4 * (n - 1) + 1));
  const flat = values.flat();
  return {
    status: "ok",
    value: { version: EXPOSURE_PROFILES_VERSION, kind, spot: S0, rangePct, spots, ivScales, values, zeros, min: Math.min(...flat), max: Math.max(...flat), excluded: ev.value.excluded, contracts: ev.value.contracts, T: ev.value.T },
  };
}

export type CumulativeProfile = {
  version: string; kind: GreekKind;
  points: { strike: number; value: number; cumulative: number; cumulativeAbs: number }[];
  total: number;
  /** Strikes between which the running sum changes sign (midpoint of the two strikes), low to high. */
  signChanges: number[];
  /** First strike at which the running sum of |exposure| reaches half its total. */
  medianStrike: number | null;
};

export function cumulativeByStrike(c: GammaChain, kind: GreekKind, sign: GexSign = { assumption: "unsigned" }): Result<CumulativeProfile> {
  const g = greekExposure(c, kind, sign);
  if (g.status !== "ok") return { status: "unavailable", reason: g.reason };
  const rows = [...g.value.result.byStrike].sort((a, b) => a.strike - b.strike);
  let cum = 0, cumAbs = 0;
  const points = rows.map((r) => { cum += r.value; cumAbs += Math.abs(r.value); return { strike: r.strike, value: r.value, cumulative: cum, cumulativeAbs: cumAbs }; });
  const signChanges: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1].cumulative, b = points[i].cumulative;
    if ((a < 0 && b > 0) || (a > 0 && b < 0)) signChanges.push((points[i - 1].strike + points[i].strike) / 2);
  }
  const half = cumAbs / 2;
  const med = cumAbs > 0 ? points.find((p) => p.cumulativeAbs >= half - 1e-9 * cumAbs) : undefined;
  return { status: "ok", value: { version: EXPOSURE_PROFILES_VERSION, kind, points, total: cum, signChanges, medianStrike: med?.strike ?? null } };
}
