/**
 * Instrument selection and index scans for the XChart Suite workspaces. Pure data and functions: no Next.js, UI
 * state, database, broker credentials or AI. The workspace fetches bars through the same chart-data route as its
 * chart and runs the product's own module engine on each instrument's completed bars only.
 */
import type { ModuleOutput } from "./engines/envelope.ts";

/** Chart symbol of an index (the chart-data route's NSEIDX namespace). */
export const indexSymbol = (index: string) => `NSEIDX:${index}`;
/** Chart symbol of an NSE cash stock. */
export const stockSymbol = (code: string) => `NSE:${code.toUpperCase()}`;
/** Chart symbol of a listed F&O contract (derivative_contracts token). */
export const contractSymbol = (exchange: "NFO" | "BFO", token: string) => `${exchange}:${token}`;

/**
 * F&O underlying for an index, when the index itself has listed options. Indices without derivatives return null
 * (their stocks may still have options: a stock's underlying is its own symbol).
 */
const INDEX_UNDERLYING: Readonly<Record<string, string>> = {
  "NIFTY 50": "NIFTY", "NIFTY BANK": "BANKNIFTY", "NIFTY FINANCIAL SERVICES": "FINNIFTY", "NIFTY NEXT 50": "NIFTYNXT50",
  "NIFTY MIDCAP SELECT": "MIDCPNIFTY", SENSEX: "SENSEX",
};
export function indexUnderlying(index: string): string | null {
  return INDEX_UNDERLYING[index.toUpperCase()] ?? null;
}

/** The index a chart symbol belongs to, when it is an index chart. */
export function indexOfSymbol(symbol: string): string | null {
  return symbol.startsWith("NSEIDX:") ? symbol.slice(7) : null;
}

/** Most instruments one scan may cover (a large index is scanned in full only up to this many members). */
export const MAX_SCAN = 100;
/** Bar requests in flight at once during a scan. */
export const SCAN_CONCURRENCY = 4;

export type ScanRow = {
  symbol: string; name: string;
  /** "ok": the engine produced a result; otherwise why there is none. */
  status: "ok" | "insufficient" | "unavailable" | "no-data" | "error";
  headline: string;
  /** The engine's first metrics (label: value), as it reports them; never re-scored here. */
  metrics: { label: string; value: string }[];
  validation: string; lastBar: number | null; source: string;
};

/** One table row from an engine output. Nothing is re-ranked or turned into a score. */
export function scanRow(symbol: string, name: string, out: ModuleOutput, source: string): ScanRow {
  return {
    symbol, name, status: out.status, headline: out.headline,
    metrics: out.metrics.slice(0, 3).map((m) => ({ label: m.label, value: m.value })),
    validation: out.meta.validation, lastBar: out.meta.timestamp, source,
  };
}

export function failedRow(symbol: string, name: string, status: "no-data" | "error", why: string): ScanRow {
  return { symbol, name, status, headline: why, metrics: [], validation: "unavailable", lastBar: null, source: "—" };
}

/** Runs `task` over `items` with at most `limit` in flight, in input order; stops early when `stopped()` is true. */
export async function runLimited<T, R>(items: readonly T[], limit: number, task: (x: T, i: number) => Promise<R>, onResult: (r: R, i: number) => void, stopped: () => boolean = () => false): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !stopped()) {
      const i = next++;
      onResult(await task(items[i], i), i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
}
