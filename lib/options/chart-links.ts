// XChart deep links for options (OSC-16). Pure and client-safe. The chart symbol formats are the ones the
// chart terminal already reads (lib/chart-data.ts): NSEIDX:/BSEIDX:<index key>, NSE:<stock>, and
// <NFO|BFO>:<contract token> for an option contract (contract charts need the user's broker history).
import { UNDERLYING_INDEX } from "./underlyings.ts";

const BSE_INDICES = new Set(["SENSEX", "BANKEX"]);

/** Chart symbol of an option underlying: its index or its NSE stock. */
export function underlyingChartSymbol(underlying: string, exchange: string = "NFO"): string {
  const idx = UNDERLYING_INDEX[underlying];
  // SENSEX and BANKEX are BSE indices whatever exchange the caller assumed (same rule as lib/agent/service.ts),
  // so links reach the canonical chart (and its drawings) instead of a separate NSEIDX:SENSEX identity.
  if (idx) return `${exchange === "BFO" || BSE_INDICES.has(idx) ? "BSEIDX" : "NSEIDX"}:${idx}`;
  return `NSE:${underlying}`;
}

/** Full-XChart link. `ws` names the workspace the chart was opened from (overlay preferences are kept per workspace). */
export function chartHref(symbol: string, tf?: string, ws?: string): string {
  return `/charts?symbol=${encodeURIComponent(symbol)}${tf ? `&tf=${encodeURIComponent(tf)}` : ""}${ws ? `&ws=${encodeURIComponent(ws)}` : ""}`;
}

/** Chart link for one listed option contract, by its contract-master token; null when the token is unknown. */
export function contractChartHref(exchange: "NFO" | "BFO", token: string | null | undefined, tf = "5m"): string | null {
  return token && /^[A-Za-z0-9_-]{1,40}$/.test(token) ? chartHref(`${exchange}:${token}`, tf) : null;
}
