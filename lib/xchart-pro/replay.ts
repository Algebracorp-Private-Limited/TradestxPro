/**
 * XReplay (B.27): bar replay on the /charts terminal without future-bar visibility.
 *
 * The terminal keeps the loaded series and derives the visible series as `bars.slice(0, cursor + 1)`. Every consumer
 * (chart, indicators, scripts, strategies, automatic tools, XVolume, XInterest, XRisk, compare) receives only the
 * visible bars, so nothing downstream can read past the cursor. Data that does not come from the bar array is cut
 * explicitly: OI sessions and option chains by date (`oiCutoff`), server pattern detections by `asOf`, and drawings
 * made before replay that are anchored after the cursor are hidden (`hiddenDrawingIds`). Alerts do not fire in replay.
 * Methodology: docs/project/XCHART_XREPLAY_METHODOLOGY.md.
 */
export type ReplayState = { cursor: number; playing: boolean; speed: number; startedAt: number };

/** Bars per second while playing. */
export const REPLAY_SPEEDS = [1, 2, 5, 10] as const;
/** Bars kept before the first replay position so indicators have history (when the series is long enough). */
export const REPLAY_MIN_HISTORY = 50;

export const clampCursor = (cursor: number, n: number) => (n <= 0 ? -1 : Math.max(0, Math.min(n - 1, Math.floor(cursor))));

/** Default start: 100 bars before the end, keeping at least REPLAY_MIN_HISTORY bars of history when possible. */
export function defaultStart(n: number): number {
  if (n <= 0) return -1;
  return clampCursor(Math.max(Math.min(REPLAY_MIN_HISTORY, n - 1), n - 101), n);
}

/** Last bar index whose time is at or before `t` (the bar that was complete at that moment); -1 when none. */
export function cursorForTime(times: readonly number[], t: number): number {
  let lo = 0, hi = times.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** Visible bars at the cursor (a new array; never includes a bar after the cursor). */
export function visibleBars<T>(bars: readonly T[], cursor: number): T[] {
  return cursor < 0 ? [] : bars.slice(0, cursor + 1);
}

const istDate = (t: number) => new Date((t + 19800) * 1000).toISOString().slice(0, 10);

/**
 * End-of-day data cut-off for the cursor, as an exclusive IST date: sessions dated before the next loaded bar's date
 * belong to bars up to the cursor (a weekly or monthly bar covers every session until the next bar starts). Null when
 * the cursor is on the last loaded bar (no cut-off needed).
 */
export function oiCutoff(times: readonly number[], cursor: number): string | null {
  return cursor >= 0 && cursor + 1 < times.length ? istDate(times[cursor + 1]) : null;
}

/**
 * Drawings that would reveal the future: drawn before replay started (not in `createdInReplay`) with any anchor
 * after the cursor bar's time. Drawings made during replay are the user's own projections and stay visible.
 */
export function hiddenDrawingIds(drawings: readonly { id: string; points: readonly { time: number }[] }[], cursorTime: number, createdInReplay: ReadonlySet<string>): string[] {
  return drawings.filter((d) => !createdInReplay.has(d.id) && d.points.some((p) => p.time > cursorTime)).map((d) => d.id);
}

/** Bar-close progress text, e.g. "Bar 120 of 400 · 2026-03-04". */
export function replayLabel(times: readonly number[], cursor: number, intraday: boolean): string {
  if (cursor < 0) return "No bars";
  const d = new Date((times[cursor] + 19800) * 1000).toISOString();
  return `Bar ${cursor + 1} of ${times.length} · ${intraday ? `${d.slice(0, 10)} ${d.slice(11, 16)} IST` : d.slice(0, 10)}`;
}
