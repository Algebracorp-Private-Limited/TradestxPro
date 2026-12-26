/**
 * Instrument and timeframe context shared across XChart PRO and the XChart Suite workspaces (XA.03/XA.04). The
 * context travels in the URL (`?symbol=…&tf=…`), so every workspace link keeps it; recent instruments are kept in
 * this browser only. Pure helpers: the storage calls live in the components.
 */
import { SYMBOL_RE, TIMEFRAMES } from "../xchart-pro/chart-grid.ts";

export const RECENT_KEY = "txp.suite.recent.v1";
export const LAST_SYMBOL_KEY = "txp.chart.last";
export const MAX_RECENT = 8;

export type SuiteContext = { symbol: string | null; tf: string | null };
export type RecentInstrument = { symbol: string; tf: string | null; at: number };

export const validSymbol = (s: unknown): s is string => typeof s === "string" && SYMBOL_RE.test(s);
export const validTf = (s: unknown): s is string => typeof s === "string" && (TIMEFRAMES as readonly string[]).includes(s);

/** Reads the context from URL search parameters; anything invalid is dropped, never guessed. */
export function readContext(params: { get(name: string): string | null }): SuiteContext {
  const symbol = params.get("symbol"), tf = params.get("tf");
  return { symbol: validSymbol(symbol) ? symbol : null, tf: validTf(tf) ? tf : null };
}

/** `route` with the context appended (only the valid parts). */
export function withContext(route: string, ctx: SuiteContext): string {
  const q = new URLSearchParams();
  if (validSymbol(ctx.symbol)) q.set("symbol", ctx.symbol);
  if (validTf(ctx.tf)) q.set("tf", ctx.tf);
  const s = q.toString();
  return s ? `${route}?${s}` : route;
}

/** Parses a stored recent list; malformed entries are dropped and duplicates removed (newest first). */
export function sanitizeRecent(raw: unknown): RecentInstrument[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: RecentInstrument[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    if (!validSymbol(r.symbol) || seen.has(r.symbol)) continue;
    const at = Number(r.at);
    if (!Number.isFinite(at) || at <= 0) continue;
    seen.add(r.symbol);
    out.push({ symbol: r.symbol, tf: validTf(r.tf) ? r.tf : null, at });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, MAX_RECENT);
}

/** Moves `symbol` to the front of the list. */
export function pushRecent(list: readonly RecentInstrument[], symbol: string, tf: string | null, at: number): RecentInstrument[] {
  if (!validSymbol(symbol)) return [...list];
  return sanitizeRecent([{ symbol, tf: validTf(tf) ? tf : null, at }, ...list.filter((r) => r.symbol !== symbol)]);
}

/** Display name of a symbol id ("NSE:RELIANCE" → "RELIANCE", "NSEIDX:NIFTY 50" → "NIFTY 50"). */
export const displaySymbol = (s: string): string => (s.includes(":") ? s.slice(s.indexOf(":") + 1) : s);
