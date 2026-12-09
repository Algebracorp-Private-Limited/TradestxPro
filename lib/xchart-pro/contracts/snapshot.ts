/**
 * XFreeze analytical snapshot contract (B.03.11). A snapshot references market data (it does not copy or
 * fabricate it), records the full chart/analysis state, and is permanently marked frozen.
 */
import type { DrawingInstance } from "../instance.ts";
import type { AnalyticalOverlay } from "./overlay.ts";

export type FrozenSnapshot = {
  schema: "xchart.snapshot";
  version: 1;
  frozen: true;
  id: string;
  createdAt: number;
  instrument: { exchange: string; symbol: string; expiry?: string; strike?: number };
  /** Market time the snapshot represents (last bar time). */
  asOf: number;
  chart: { timeframe: string; style: string; visibleRange?: { from: number; to: number } };
  drawings: DrawingInstance[];
  indicators: { id: string; params: Record<string, number> }[];
  marketDataRef: { source: string; firstBar: number; lastBar: number; bars: number; checksum: string };
  strategyState?: Record<string, unknown>;
  optionChainRef?: { source: string; expiry: string; asOf: number };
  volumeProfileRef?: { method: string; from: number; to: number };
  overlays: AnalyticalOverlay[];
  aiContext?: { promptId: string; promptVersion: string; summary: string };
};

/** FNV-1a checksum of bar data, to prove a snapshot refers to the exact data it was taken from. */
export function barsChecksum(bars: { t: number; o: number; h: number; l: number; c: number; v: number }[]): string {
  let h = 0x811c9dc5;
  const s = bars.map((b) => `${b.t},${b.o},${b.h},${b.l},${b.c},${b.v}`).join(";");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function validateSnapshot(s: unknown): string[] {
  const e: string[] = [];
  const o = s as FrozenSnapshot;
  if (!o || o.schema !== "xchart.snapshot") return ["not an XChart snapshot"];
  if (o.version !== 1) e.push("unsupported snapshot version");
  if (o.frozen !== true) e.push("snapshot must be marked frozen");
  if (!o.instrument?.symbol || !o.instrument?.exchange) e.push("instrument required");
  if (!Number.isFinite(o.asOf) || !Number.isFinite(o.createdAt)) e.push("timestamps required");
  if (!o.marketDataRef?.checksum || !(o.marketDataRef.bars >= 0)) e.push("market-data reference required");
  if (!Array.isArray(o.drawings) || !Array.isArray(o.overlays) || !Array.isArray(o.indicators)) e.push("state arrays required");
  if (o.marketDataRef && o.asOf !== o.marketDataRef.lastBar) e.push("asOf must equal the last referenced bar");
  return e;
}
