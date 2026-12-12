/**
 * Composite volume profile with volume nodes (B.46).
 *
 * One profile over a chosen range of bars (the last N bars, or every loaded bar), with:
 * - the B.11 `volumeProfile` rows, POC and value area (each bar's volume spread uniformly over its high–low range:
 *   a labelled approximation of volume at price, not traded volume at price);
 * - **high-volume nodes (HVN)** and **low-volume nodes (LVN)**: peaks and troughs of the row histogram after a
 *   centred moving average, kept only when their topographic prominence is at least a stated share of the
 *   largest smoothed row;
 * - where the POC sits in the profile's price range (0 = low, 1 = high), a description of shape only.
 *
 * Nodes are descriptive levels of where bar volume concentrated (or thinned) in the range. No claim is made that
 * price reacts at them; that needs an out-of-sample study (none has been run).
 *
 * Causality: the profile uses only the bars in the range, which ends at the last loaded bar. When the last bar is
 * still forming the profile is marked developing.
 */
import { DEFAULT_VALUE_AREA, MIN_VOLUME_SHARE, volumeProfile, type VolumeProfile, type VPBar } from "./volume-profile.ts";

export const COMPOSITE_PROFILE_VERSION = "xvolume-composite-1";
export type CompositeRange = "20" | "50" | "100" | "250" | "all";
export const COMPOSITE_RANGES: { id: CompositeRange; label: string }[] = [
  { id: "20", label: "Last 20 bars" }, { id: "50", label: "Last 50 bars" }, { id: "100", label: "Last 100 bars" },
  { id: "250", label: "Last 250 bars" }, { id: "all", label: "All loaded bars" },
];
export const MIN_COMPOSITE_BARS = 10;

export type VolumeNode = { kind: "hvn" | "lvn"; row: number; price: number; lo: number; hi: number; smoothed: number; prominence: number };
export type NodeOptions = { window?: number; prominence?: number };
export type CompositeOptions = NodeOptions & { rows?: number; valueArea?: number };
export type CompositeProfile = {
  version: string; from: number; to: number; bars: number;
  profile: VolumeProfile;
  smoothed: number[];
  hvn: VolumeNode[]; lvn: VolumeNode[];
  /** POC position in the profile's price range: 0 at the low, 1 at the high. */
  pocPosition: number;
  settings: Required<CompositeOptions>;
};
type Result<T> = { status: "ok"; value: T } | { status: "unavailable"; reason: string };

const DEFAULTS: Required<CompositeOptions> = { rows: 48, valueArea: DEFAULT_VALUE_AREA, window: 2, prominence: 0.1 };

/** Centred moving average over 2w+1 rows; the window is truncated at the ends. */
export function smoothRows(v: readonly number[], w: number): number[] {
  return v.map((_, i) => {
    let s = 0, n = 0;
    for (let j = Math.max(0, i - w); j <= Math.min(v.length - 1, i + w); j++) { s += v[j]; n++; }
    return s / n;
  });
}

/**
 * Peaks of a series with their topographic prominence: for a local maximum (plateaus count once, at their first
 * index), walk left and right until a strictly higher value or the end; each side's base is the minimum on that
 * walk; prominence = peak − the higher of the two bases. A peak at the first or last row has one side only.
 */
export function peaks(s: readonly number[]): { i: number; prominence: number }[] {
  const out: { i: number; prominence: number }[] = [];
  const n = s.length;
  for (let i = 0; i < n; i++) {
    if (i > 0 && s[i - 1] >= s[i]) continue; // not the first index of a rise
    let j = i;
    while (j + 1 < n && s[j + 1] === s[i]) j++; // plateau
    if (j + 1 < n && s[j + 1] > s[i]) continue; // still rising
    // A side with no rows at all (peak at the first or last row) has no base and is ignored.
    const bases: number[] = [];
    if (i > 0) { let m = Infinity; for (let k = i - 1; k >= 0 && s[k] <= s[i]; k--) m = Math.min(m, s[k]); bases.push(m); }
    if (j < n - 1) { let m = Infinity; for (let k = j + 1; k < n && s[k] <= s[i]; k++) m = Math.min(m, s[k]); bases.push(m); }
    out.push({ i, prominence: bases.length ? s[i] - Math.max(...bases) : s[i] });
    i = j;
  }
  return out;
}

/** HVN and LVN rows of a profile. LVNs at the first or last row are profile tails, not nodes, and are dropped. */
export function volumeNodes(p: VolumeProfile, opts: NodeOptions = {}): { smoothed: number[]; hvn: VolumeNode[]; lvn: VolumeNode[] } {
  const w = opts.window ?? DEFAULTS.window, prom = opts.prominence ?? DEFAULTS.prominence;
  const s = smoothRows(p.rows.map((r) => r.volume), w);
  const top = Math.max(...s, 0);
  if (top <= 0) return { smoothed: s, hvn: [], lvn: [] };
  const node = (kind: VolumeNode["kind"], i: number, prominence: number): VolumeNode => ({ kind, row: i, price: (p.rows[i].lo + p.rows[i].hi) / 2, lo: p.rows[i].lo, hi: p.rows[i].hi, smoothed: s[i], prominence });
  const hvn = peaks(s).filter((x) => x.prominence >= prom * top).map((x) => node("hvn", x.i, x.prominence));
  const lvn = peaks(s.map((x) => -x)).filter((x) => x.i > 0 && x.i < s.length - 1 && x.prominence >= prom * top).map((x) => node("lvn", x.i, x.prominence));
  return { smoothed: s, hvn, lvn };
}

/** Index range [from, to] of a composite range over n bars. */
export function compositeSpan(n: number, range: CompositeRange): [number, number] {
  const k = range === "all" ? n : Math.min(n, Number(range));
  return [n - k, n - 1];
}

export function compositeProfile(bars: readonly VPBar[], range: CompositeRange, opts: CompositeOptions = {}): Result<CompositeProfile> {
  const s = { ...DEFAULTS, ...opts };
  if (bars.length < MIN_COMPOSITE_BARS) return { status: "unavailable", reason: `Needs at least ${MIN_COMPOSITE_BARS} bars (have ${bars.length}).` };
  const [from, to] = compositeSpan(bars.length, range);
  if (to - from + 1 < MIN_COMPOSITE_BARS) return { status: "unavailable", reason: `The range holds fewer than ${MIN_COMPOSITE_BARS} bars.` };
  const p = volumeProfile(bars.slice(from, to + 1), s.rows, s.valueArea);
  if (!p) return { status: "unavailable", reason: "No usable bars in the range." };
  if (p.volumeShare < MIN_VOLUME_SHARE || p.total <= 0) return { status: "unavailable", reason: "This series carries no usable volume in the range (common for indices)." };
  const lo = p.rows[0].lo, hi = p.rows[p.rows.length - 1].hi;
  const nodes = volumeNodes(p, s);
  return {
    status: "ok",
    value: { version: COMPOSITE_PROFILE_VERSION, from, to, bars: p.bars, profile: p, ...nodes, pocPosition: hi > lo ? (p.pocPrice - lo) / (hi - lo) : 0.5, settings: s },
  };
}
