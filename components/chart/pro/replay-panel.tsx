"use client";

import { useMemo } from "react";
import { MODULE_COLORS } from "@/lib/xchart-pro/tokens";
import { REPLAY_SPEEDS, cursorForTime, replayLabel, visibleBars } from "@/lib/xchart-pro/replay";

const btn = "rounded border border-line px-1.5 py-0.5 hover:bg-hover disabled:opacity-40";

/**
 * XReplay strip (B.27): step, play/pause, speed and jump to a date. Everything on the chart is computed from the bars
 * up to the cursor; the notes say what else is cut or paused.
 */
export function ReplayStrip({ times, cursor, playing, speed, intraday, notes, onCursor, onPlaying, onSpeed, onExit, trading, onTrading }: {
  times: readonly number[]; cursor: number; playing: boolean; speed: number; intraday: boolean; notes: string[];
  onCursor(i: number): void; onPlaying(v: boolean): void; onSpeed(v: number): void; onExit(): void;
  /** XReplay PRO (B.68): simulated-trading panel toggle. */
  trading?: boolean; onTrading?(): void;
}) {
  const n = times.length, atEnd = cursor >= n - 1;
  const iso = (t: number) => new Date((t + 19800) * 1000).toISOString().slice(0, 10);
  return (
    <div role="region" aria-label="Bar replay" className="flex max-h-[40vh] items-start gap-3 overflow-y-auto border-b border-line bg-panel px-3 py-1.5 text-[11px] md:max-h-none md:overflow-visible">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium" style={{ color: MODULE_COLORS.XReplay }}>Bar replay</span>
          <button className={btn} onClick={() => onCursor(cursor - 10)} disabled={cursor <= 0} aria-label="Back 10 bars">« 10</button>
          <button className={btn} onClick={() => onCursor(cursor - 1)} disabled={cursor <= 0} aria-label="Back one bar">‹ 1</button>
          <button className={btn} onClick={() => onPlaying(!playing)} disabled={atEnd && !playing} aria-label={playing ? "Pause" : "Play"}>{playing ? "Pause" : "Play"}</button>
          <button className={btn} onClick={() => onCursor(cursor + 1)} disabled={atEnd} aria-label="Forward one bar">1 ›</button>
          <button className={btn} onClick={() => onCursor(cursor + 10)} disabled={atEnd} aria-label="Forward 10 bars">10 »</button>
          <label className="sr-only" htmlFor="rp-speed">Speed</label>
          <select id="rp-speed" value={speed} onChange={(e) => onSpeed(Number(e.target.value))} className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]">
            {REPLAY_SPEEDS.map((s) => <option key={s} value={s}>{s} bar{s > 1 ? "s" : ""}/s</option>)}
          </select>
          <label htmlFor="rp-date" className="flex items-center gap-1 text-muted">Jump to
            <input id="rp-date" type="date" min={n ? iso(times[0]) : undefined} max={n ? iso(times[n - 1]) : undefined} value={n && cursor >= 0 ? iso(times[cursor]) : ""}
              onChange={(e) => { if (!e.target.value) return; const t = Date.parse(`${e.target.value}T23:59:59+05:30`) / 1000; const i = cursorForTime(times, t); if (i >= 0) onCursor(i); }}
              className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]" />
          </label>
          <span className="font-mono text-muted" role="status">{replayLabel(times, cursor, intraday)}</span>
          {onTrading && <button className={btn} onClick={onTrading} aria-pressed={!!trading} data-testid="xreplay-trade-toggle" style={trading ? { borderColor: MODULE_COLORS.XReplay, color: MODULE_COLORS.XReplay } : undefined}>Trade (simulated)</button>}
          <button className={btn} onClick={onExit}>Exit replay</button>
        </div>
        <p className="text-muted">{notes.join(" ")}</p>
      </div>
    </div>
  );
}

/** Visible series at the replay cursor (the loaded state unchanged when not replaying). A hook so its result is frozen. */
export function useReplayView<S extends { bars: readonly unknown[] }>(loaded: S, cursor: number | null): S {
  return useMemo(() => (cursor === null ? loaded : { ...loaded, bars: visibleBars(loaded.bars, cursor) }), [loaded, cursor]);
}
