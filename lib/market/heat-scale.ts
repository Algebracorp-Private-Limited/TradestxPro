// Colour scales for the market heatmap (MKT-06). Pure and client-safe: the page shades tiles with it.

/** How a colour metric is shaded: around zero, around 1× on a log scale, or from low to high on a log scale. */
export type ColourScale = { kind: "diverging"; range: number } | { kind: "ratio"; range: number } | { kind: "sequential" };

/**
 * Colour of a value on a metric's scale as a signed intensity in [−1, 1] (diverging and ratio) or [0, 1]
 * (sequential, against the largest value shown). Null for a missing value. The UI maps it to its theme colours.
 */
export function intensity(v: number | null, scale: ColourScale, max: number): number | null {
  if (v === null || !Number.isFinite(v)) return null;
  if (scale.kind === "diverging") return Math.max(-1, Math.min(1, v / scale.range));
  if (scale.kind === "ratio") return v > 0 ? Math.max(-1, Math.min(1, Math.log(v) / Math.log(scale.range))) : -1;
  return max > 0 && v > 0 ? Math.max(0, Math.min(1, Math.log1p(v) / Math.log1p(max))) : 0;
}
