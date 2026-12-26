/**
 * XI.25A.09 per-agent autonomous dashboards (pure). Each private agent page shows the same panel for its own lanes:
 * universe and coverage, the market watch of everything scanned this session, autonomous recommendations with entry,
 * stop, targets and exits, what the monitor is following, watch and rejected candidates with their reasons, history,
 * and the chart of the exact instrument recommended (the option contract's own premium chart, never the
 * underlying's in its place).
 */
import { chartHref, underlyingChartSymbol } from "../../options/chart-links.ts";
import type { Lane } from "./discovery.ts";

export type DashboardAgent = "equity" | "futures" | "options" | "commodity" | "forex" | "crypto";

export const AGENT_LANES: Record<DashboardAgent, Lane[]> = {
  equity: ["equity", "investment"],
  futures: ["index_future", "stock_future"],
  options: ["index_option", "stock_option"],
  commodity: ["commodity"],
  forex: ["forex"],
  crypto: ["crypto"],
};

/** The archive agent names (agent_recommendations.agent) whose discovery records each dashboard lists. */
export const AGENT_RECORDS: Record<DashboardAgent, string[]> = {
  equity: ["equity", "investment"], futures: ["futures"], options: ["options"], commodity: ["commodity"], forex: ["forex"], crypto: ["crypto"],
};

export type ParsedInstrument =
  | { kind: "stock"; symbol: string }
  | { kind: "future"; exchange: "NFO" | "BFO"; underlying: string; expiry: string }
  | { kind: "option"; exchange: "NFO" | "BFO"; underlying: string; expiry: string; strike: number; right: "CE" | "PE" }
  | { kind: "crypto"; symbol: string }
  | { kind: "unsupported"; venue: string; id: string };

/** Reads the instrument ids discovery records (see discovery.ts from* converters). */
export function parseInstrument(id: string): ParsedInstrument {
  const p = id.split(":");
  if (p[0] === "NSE" && p.length === 2) return { kind: "stock", symbol: p[1] };
  if ((p[0] === "NFO" || p[0] === "BFO") && p[1] === "FUT" && p.length >= 4) return { kind: "future", exchange: p[0], underlying: p[2], expiry: p[3] };
  if ((p[0] === "NFO" || p[0] === "BFO") && p[1] === "OPT" && p.length >= 6) {
    const strike = Number(p[4]);
    if (Number.isFinite(strike) && (p[5] === "CE" || p[5] === "PE")) return { kind: "option", exchange: p[0], underlying: p[2], expiry: p[3], strike, right: p[5] };
  }
  if (p[0] === "DELTA") return { kind: "crypto", symbol: p[p.length - 1] };
  return { kind: "unsupported", venue: p[0], id };
}

export type ChartRef = { href: string | null; symbol: string | null; label: string; note: string | null };

const tfFor = (horizon: string) => (horizon === "intraday" || horizon === "scalping" ? "5m" : horizon === "swing" ? "1h" : "1D");

/**
 * The chart for the exact recommended instrument. `token` is the contract-master token for a future or option
 * (null when the contract is not in the master). An option without a token gets NO chart rather than the underlying's.
 */
export function exactChart(id: string, horizon: string, token: string | null): ChartRef {
  const p = parseInstrument(id);
  const tf = tfFor(horizon);
  if (p.kind === "stock") return { href: chartHref(`NSE:${p.symbol}`, tf, "agent"), symbol: `NSE:${p.symbol}`, label: `${p.symbol} chart`, note: null };
  if (p.kind === "crypto") return { href: chartHref(`DELTA:${p.symbol}`, tf, "agent"), symbol: `DELTA:${p.symbol}`, label: `${p.symbol} chart (Delta)`, note: null };
  if (p.kind === "option" || p.kind === "future") {
    const name = p.kind === "option" ? `${p.underlying} ${p.expiry} ${p.strike} ${p.right}` : `${p.underlying} ${p.expiry} future`;
    if (token && /^[A-Za-z0-9_-]{1,40}$/.test(token)) {
      return { href: chartHref(`${p.exchange}:${token}`, tf === "1D" ? "1D" : "5m", "agent"), symbol: `${p.exchange}:${token}`, label: p.kind === "option" ? `${name} premium chart` : `${name} chart`, note: "Contract charts use the owner's broker history (Dhan or ICICI)." };
    }
    return { href: null, symbol: null, label: name, note: `${name} is not in the contract master, so its own chart cannot be opened; the underlying's chart is not shown in its place.` };
  }
  return { href: null, symbol: null, label: p.id, note: `No ${p.venue} data source is configured, so this instrument has no chart.` };
}

/** The underlying's chart, offered separately and labelled as such. */
export function underlyingChart(underlying: string, assetClass: string, horizon: string): string | null {
  if (assetClass === "equity") return chartHref(`NSE:${underlying}`, tfFor(horizon), "agent");
  if (assetClass === "option" || assetClass === "future") return chartHref(underlyingChartSymbol(underlying), tfFor(horizon), "agent");
  if (assetClass === "crypto") return null;
  return null;
}

/** Market-watch row links: the instrument's chart and the agent page's full research for it. */
export function itemLinks(lane: Lane, instrument: string): { chart: string | null; research: string | null } {
  const sym = instrument.replace(/^(NSE|NFO|NSEIDX):/, "").trim();
  if (!/^[A-Z0-9&_.\- ]{1,40}$/i.test(sym)) return { chart: null, research: null };
  const q = encodeURIComponent(sym);
  if (lane === "equity" || lane === "investment") return { chart: underlyingChart(sym, "equity", lane === "investment" ? "investment" : "swing"), research: `/agent/xintelligence/equity?symbol=${q}` };
  if (lane === "stock_option" || lane === "index_option") return { chart: underlyingChart(sym, "option", "positional"), research: `/agent/xintelligence/options?symbol=${q}` };
  if (lane === "stock_future" || lane === "index_future") return { chart: underlyingChart(sym, "future", "positional"), research: `/agent/xintelligence/futures?symbol=${q}` };
  return { chart: null, research: null };
}

export type ItemRow = { lane: Lane; instrument: string; status: string; reason: string | null; scannedAt: string | null; recId: number | null };

/** Market watch summary of the latest session's items: counts per outcome and the non-qualified candidates by status. */
export function watchSummary(items: ItemRow[]) {
  const counts: Record<string, number> = {};
  for (const i of items) counts[i.status] = (counts[i.status] ?? 0) + 1;
  const pick = (s: string) => items.filter((i) => i.status === s);
  return { counts, qualified: pick("qualified"), watch: pick("watch"), withheld: pick("withheld"), rejected: pick("rejected"), insufficient: pick("insufficient"), failed: pick("failed"), queued: pick("queued").length + pick("claimed").length };
}
