/**
 * Logical time axis over bar open times (UTC seconds): fractional bar index ↔ time, extrapolating beyond the
 * ends with the median recent bar spacing (same convention as the SDK store, so anchors stay where they were
 * drawn across zoom, pan, resize and reload). Drawings store times, never pixels.
 */
export type TimeAxis = { indexOfTime(t: number): number; timeAt(i: number): number; step(): number; length: number };

export function timeAxis(times: readonly number[]): TimeAxis {
  const n = times.length;
  let cached: number | null = null;
  const step = () => {
    if (cached !== null) return cached;
    if (n < 2) return (cached = 86400);
    const d: number[] = [];
    for (let i = Math.max(1, n - 64); i < n; i++) d.push(times[i] - times[i - 1]);
    d.sort((a, b) => a - b);
    return (cached = d[d.length >> 1] || 86400);
  };
  return {
    length: n,
    step,
    indexOfTime(t) {
      if (!n) return 0;
      if (t <= times[0]) return (t - times[0]) / step();
      if (t >= times[n - 1]) return n - 1 + (t - times[n - 1]) / step();
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (times[m] <= t) lo = m;
        else hi = m;
      }
      if (times[lo] === t) return lo;
      return lo + (t - times[lo]) / (times[hi] - times[lo]);
    },
    timeAt(i) {
      if (!n) return 0;
      if (i <= 0) return Math.round(times[0] + i * step());
      if (i >= n - 1) return Math.round(times[n - 1] + (i - (n - 1)) * step());
      const lo = Math.floor(i);
      return Math.round(times[lo] + (i - lo) * (times[lo + 1] - times[lo]));
    },
  };
}
