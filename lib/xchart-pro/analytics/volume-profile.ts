/**
 * Volume-by-price profile from OHLCV bars (B.11), labelled as an approximation.
 *
 * Without trade-by-trade data the volume traded at each price is not observed. Each bar's volume is therefore spread
 * **uniformly over its high–low range** and assigned to price rows in proportion to overlap. A bar with h = l puts
 * all its volume in the row containing that price.
 *
 * The up/down split assigns a whole bar's volume by its body: up if close ≥ open. This is a bar-direction proxy,
 * not buyer- or seller-initiated volume, which needs classified trades (B.34).
 *
 * - **POC:** the row with the most volume. Ties go to the row closest to the range midpoint.
 * - **Value area:** starts at the POC and repeatedly adds the adjacent row with more volume (the lower row on ties)
 *   until it holds at least `valueArea` (default 70%) of the total. VAH and VAL are its upper and lower edges.
 *
 * Methodology: docs/project/XCHART_VOLUME_TOOLS_METHODOLOGY.md.
 */
export type VPBar = { o: number; h: number; l: number; c: number; v?: number };
export type VPRow = { lo: number; hi: number; volume: number; up: number; down: number };
export type VolumeProfile = {
  rows: VPRow[]; total: number; poc: number; vah: number; val: number;
  pocPrice: number; valueArea: number; valueAreaVolume: number;
  /** Share of bars with usable volume (finite, ≥ 0). */
  volumeShare: number; bars: number;
};

export const DEFAULT_ROWS = 24;
export const DEFAULT_VALUE_AREA = 0.7;
export const MIN_VOLUME_SHARE = 0.8;

export function volumeProfile(bars: readonly VPBar[], rows = DEFAULT_ROWS, valueArea = DEFAULT_VALUE_AREA): VolumeProfile | null {
  const ok = bars.filter((b) => [b.o, b.h, b.l, b.c].every(Number.isFinite) && b.h >= b.l);
  if (!ok.length || rows < 1) return null;
  const withVol = ok.filter((b) => Number.isFinite(b.v) && (b.v as number) >= 0);
  const lo = Math.min(...ok.map((b) => b.l)), hi = Math.max(...ok.map((b) => b.h));
  const n = hi > lo ? Math.floor(rows) : 1, step = hi > lo ? (hi - lo) / n : 1;
  const R: VPRow[] = Array.from({ length: n }, (_, k) => ({ lo: lo + k * step, hi: k === n - 1 ? hi : lo + (k + 1) * step, volume: 0, up: 0, down: 0 }));
  const rowOf = (p: number) => Math.min(n - 1, Math.max(0, Math.floor((p - lo) / step)));
  for (const b of withVol) {
    const v = b.v as number, side: "up" | "down" = b.c >= b.o ? "up" : "down";
    if (v === 0) continue;
    if (b.h === b.l || n === 1) {
      const r = R[rowOf(b.l)];
      r.volume += v; r[side] += v;
      continue;
    }
    const span = b.h - b.l;
    for (let k = rowOf(b.l); k <= rowOf(b.h); k++) {
      const ov = Math.min(b.h, R[k].hi) - Math.max(b.l, R[k].lo);
      if (ov <= 0) continue;
      const x = (v * ov) / span;
      R[k].volume += x; R[k][side] += x;
    }
  }
  const total = R.reduce((s, r) => s + r.volume, 0);
  const mid = (lo + hi) / 2;
  let poc = 0;
  for (let k = 1; k < n; k++) {
    const better = R[k].volume > R[poc].volume || (R[k].volume === R[poc].volume && Math.abs((R[k].lo + R[k].hi) / 2 - mid) < Math.abs((R[poc].lo + R[poc].hi) / 2 - mid));
    if (better) poc = k;
  }
  let a = poc, b = poc, acc = R[poc].volume;
  while (total > 0 && acc < valueArea * total - 1e-12 && (a > 0 || b < n - 1)) {
    const below = a > 0 ? R[a - 1].volume : -1, above = b < n - 1 ? R[b + 1].volume : -1;
    if (above > below) acc += R[++b].volume;
    else acc += R[--a].volume;
  }
  return {
    rows: R, total, poc, vah: R[b].hi, val: R[a].lo, pocPrice: (R[poc].lo + R[poc].hi) / 2, valueArea, valueAreaVolume: acc,
    volumeShare: withVol.length / ok.length, bars: ok.length,
  };
}
