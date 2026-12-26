// The owner's recorded broker feed for one chart (docs/operations/FEED_RECORDER.md). Read only: a single GET of
// /api/chart/flow. Nothing is ever sent from the browser; files loaded in the Footprint panel stay in the browser.
import type { FlowMinute } from "@/lib/xchart-pro/microstructure/tick-flow";

export type RecorderReport = { source: string; seenAt: string; info: { state?: string; note?: string; coverage?: number | null } };
export type RecordedFlow = {
  series: string | null; note: string | null; recorder: RecorderReport[];
  minutes: FlowMinute[]; provider: string; source: string; tick: number | null; fetchedAt: number;
};

/** null when there is nothing for this viewer (not the owner: 404/401) or the request failed. */
export async function loadRecordedFlow(symbol: string, date: string): Promise<RecordedFlow | null> {
  const q = new URLSearchParams({ symbol, ...(date ? { date } : {}) });
  const r = await fetch(`/api/chart/flow?${q}`, { method: "GET", credentials: "same-origin" }).catch(() => null);
  if (!r?.ok) return null;
  const d = await r.json().catch(() => null) as Partial<RecordedFlow> | null;
  if (!d) return null;
  return {
    series: d.series ?? null, note: d.note ?? null, recorder: d.recorder ?? [], minutes: d.minutes ?? [],
    provider: d.provider ?? "Dhan", source: d.source ?? "dhan-feed", tick: d.tick ?? null, fetchedAt: Date.now() / 1000,
  };
}
