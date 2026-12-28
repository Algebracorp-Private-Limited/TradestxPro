/**
 * XI.19 Opportunity Centre (pure): sections, filters, table rows and summary cards over the immutable archive
 * (XI.20) and the monitor's current decisions (XI.18). It only reads what the agents recorded: the original
 * recommendation is shown as recorded, and the current action comes from later events or the monitor.
 */
import { recCode, STATUS_LABEL, type Derived, type StoredEvent, type StoredRec } from "../../agent/archive/model.ts";
import type { MonitorAction, Severity } from "./monitor-decision.ts";

export const SECTIONS = [
  ["overview", "Overview"], ["today", "Today's Recommendations"], ["live", "Live Monitoring"],
  ["equity", "Equity Opportunities"], ["futures", "Futures Opportunities"], ["options", "Options Opportunities"],
  ["commodity", "Commodity Opportunities"], ["forex", "Forex Opportunities"], ["crypto", "Crypto Opportunities"],
  ["followups", "Follow-up Recommendations"], ["upcoming", "Upcoming Opportunities"], ["watchlist", "Watchlist"],
  ["active", "Active Positions"], ["closed", "Closed Positions"], ["archive", "Recommendation Archive"],
  ["performance", "Agent Performance"], ["health", "Agent Health"], ["settings", "Settings"],
] as const;
export type SectionId = (typeof SECTIONS)[number][0];

export const ASSET_TABS = [["all", "All"], ["equity", "Equity"], ["futures", "Futures"], ["options", "Options"], ["commodity", "Commodity"], ["forex", "Forex"], ["crypto", "Crypto"]] as const;
export type AssetTab = (typeof ASSET_TABS)[number][0];
export const HORIZONS = [["investment", "Investment"], ["swing", "Swing"], ["positional", "Positional"], ["intraday", "Intraday"], ["scalping", "Scalping"], ["strategy", "Strategy"]] as const;
export type HorizonId = (typeof HORIZONS)[number][0];

/** Where each section's live research runs (the Centre itself lists recorded output). */
export const RESEARCH_LINKS: Partial<Record<SectionId, string>> = {
  equity: "/agent/xintelligence/equity", futures: "/agent/xintelligence/futures", options: "/agent/xintelligence/options",
  commodity: "/agent/xintelligence/commodity", forex: "/agent/xintelligence/forex", crypto: "/agent/xintelligence/crypto",
};

const ASSET_OF: Record<StoredRec["assetClass"], Exclude<AssetTab, "all">> = { equity: "equity", option: "options", option_strategy: "options", future: "futures", commodity: "commodity", forex: "forex", crypto: "crypto" };
const EXCHANGE_OF: Record<StoredRec["assetClass"], string> = { equity: "NSE", option: "NFO", option_strategy: "NFO", future: "NFO", commodity: "MCX", forex: "CDS", crypto: "Delta Exchange" };

export function horizonOf(rec: Pick<StoredRec, "horizon" | "source">): HorizonId {
  if (rec.source === "scan_strategy") return "strategy";
  const h = rec.horizon.toLowerCase();
  if (h === "12m" || h.includes("invest") || h.includes("long") || h.includes("medium")) return "investment";
  if (h === "3m" || h.includes("position")) return "positional";
  if (h.includes("swing")) return "swing";
  if (h.includes("scalp")) return "scalping";
  return "intraday";
}

/** Direction of the original recommendation, from its strategy and action (never inferred from later prices). */
export function directionOf(rec: Pick<StoredRec, "strategy" | "action">): "bullish" | "bearish" | "neutral" {
  const s = `${rec.strategy} ${rec.action}`.toLowerCase();
  if (/put|bear|short|sell/.test(s) && !/long_call/.test(s)) return "bearish";
  if (/call|bull|long|buy|trend/.test(s)) return "bullish";
  return "neutral";
}

const LATEST_ACTION: Partial<Record<StoredEvent["kind"], string>> = {
  ORIGINAL: "AWAITING ENTRY", REAFFIRMED: "AWAITING ENTRY", HOLD: "HOLD", TRAIL_SL: "TRAIL SL", PARTIAL_EXIT: "PARTIAL EXIT", EXIT: "EXIT",
  POSITION_LOGGED: "HOLD", POSITION_CLOSED: "CLOSED",
  ENTRY_TRIGGERED: "HOLD", ADD: "ADD", REDUCE: "REDUCE", HEDGE: "HEDGE", REVERSAL_WARNING: "REVERSAL WARNING", REVERSAL_CONFIRMED: "REVERSAL CONFIRMED",
  RE_ENTRY_WATCH: "RE-ENTRY WATCH", WAIT: "WAIT", NO_TRADE: "NO TRADE", DATA_INTERRUPTED: "DATA INTERRUPTED", TARGET_HIT: "PARTIAL EXIT", STOP_HIT: "EXIT", NOT_TRIGGERED: "NOT TRIGGERED", EXPIRED: "EXPIRED", CANCELLED: "CANCELLED", FAILED: "FAILED", SUPERSEDED: "SUPERSEDED",
};

export type MonitorView = { action: MonitorAction; severity: Severity | null; at: string; reasons: string[] };
export type Row = {
  id: number; code: string; instrument: string; underlying: string; assetClass: StoredRec["assetClass"]; asset: Exclude<AssetTab, "all">; exchange: string;
  contract: string | null; originalTime: string; researchDate: string; horizon: HorizonId; strategy: string; originalAction: string; direction: "bullish" | "bearish" | "neutral";
  currentAction: string; severity: Severity | null; entry: number | null; currentPrice: number | null; stop: number | null; t1: number | null; t2: number | null;
  rewardRisk: number | null; conviction: number | null;
  /** Evidence groups recorded with the recommendation (autonomous research records evidence, not a conviction score). */
  evidence: { for: number; against: number } | null;
  lastUpdate: string; monitoring: string; status: Derived["status"]; outcome: Derived["outcome"];
  followUps: number; positionRef: string | null; chartSymbol: string;
};

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Counts of the supporting and contradicting evidence stored in a recommendation's original record. */
export function evidenceOf(original: unknown): { for: number; against: number } | null {
  const o = original as { supporting?: unknown; contradicting?: unknown } | null;
  if (!o || (!Array.isArray(o.supporting) && !Array.isArray(o.contradicting))) return null;
  return { for: Array.isArray(o.supporting) ? o.supporting.length : 0, against: Array.isArray(o.contradicting) ? o.contradicting.length : 0 };
}

export function toRow(e: { rec: StoredRec; events: StoredEvent[]; d: Derived }, monitor: MonitorView | null, price: number | null): Row {
  const { rec, events, d } = e;
  const entry = d.levels.entry ?? null, stop = d.levels.stopLoss ?? null, t1 = d.levels.targets?.[0] ?? null, t2 = d.levels.targets?.[1] ?? null;
  const rr = entry !== null && stop !== null && t1 !== null && entry !== stop ? r2(Math.abs(t1 - entry) / Math.abs(entry - stop)) : null;
  const ref = [...events].reverse().find((x) => x.positionRef)?.positionRef ?? null;
  const closed = ["closed", "not_triggered", "expired", "cancelled", "failed", "superseded"].includes(d.status);
  const current = !closed && monitor ? monitor.action : (LATEST_ACTION[d.latestKind] ?? d.latestKind.replaceAll("_", " "));
  const monitoring = closed ? STATUS_LABEL[d.status] : monitor ? `Monitored (${new Date(monitor.at).toISOString().slice(11, 16)} UTC)` : d.status === "triggered" ? "Position logged; awaiting the monitor" : "Watching for entry";
  return {
    id: rec.id, code: recCode(rec.id, rec.researchDate), instrument: rec.instrument, underlying: rec.underlying, assetClass: rec.assetClass, asset: ASSET_OF[rec.assetClass],
    exchange: EXCHANGE_OF[rec.assetClass], contract: rec.assetClass === "option" || rec.assetClass === "future" ? rec.instrument : null, originalTime: rec.createdAt,
    researchDate: rec.researchDate, horizon: horizonOf(rec), strategy: rec.strategy, originalAction: rec.action, direction: directionOf(rec),
    currentAction: current, severity: closed ? null : monitor?.severity ?? null, entry, currentPrice: price, stop, t1, t2, rewardRisk: rr, conviction: d.conviction, evidence: evidenceOf(rec.original),
    lastUpdate: monitor && monitor.at > d.latestAt ? monitor.at : d.latestAt, monitoring, status: d.status, outcome: d.outcome,
    followUps: events.filter((x) => x.kind !== "ORIGINAL").length, positionRef: ref,
    chartSymbol: rec.assetClass === "equity" ? `NSE:${rec.underlying}` : rec.underlying,
  };
}

export type Filters = { section: SectionId; asset: AssetTab; horizon: HorizonId | null };

const ACTIVE = new Set<Row["status"]>(["triggered"]);
const CLOSED = new Set<Row["status"]>(["closed"]);

export function filterRows(rows: readonly Row[], f: Filters, today: string): Row[] {
  return rows.filter((r) => {
    if (f.asset !== "all" && r.asset !== f.asset) return false;
    if (f.horizon && r.horizon !== f.horizon) return false;
    switch (f.section) {
      case "today": return r.researchDate === today;
      case "live": return r.monitoring.startsWith("Monitored");
      case "equity": case "futures": case "options": case "commodity": case "forex": case "crypto": return r.asset === f.section;
      case "followups": return r.followUps > 0;
      case "upcoming": return r.status === "open";
      case "active": return ACTIVE.has(r.status);
      case "closed": return CLOSED.has(r.status);
      default: return true;
    }
  });
}

export type Summary = Record<"new" | "bullish" | "bearish" | "monitoring" | "awaiting" | "hold" | "add" | "partial" | "exit" | "invalidated", number>;
export const SUMMARY_LABEL: Record<keyof Summary, string> = {
  new: "New recommendations", bullish: "Bullish", bearish: "Bearish", monitoring: "Under monitoring", awaiting: "Awaiting confirmation",
  hold: "Hold", add: "Add", partial: "Partial exit", exit: "Exit", invalidated: "Invalidated",
};

export function summary(rows: readonly Row[], today: string): Summary {
  const live = rows.filter((r) => !["closed", "not_triggered", "expired", "cancelled", "failed", "superseded"].includes(r.status));
  const act = (a: string) => live.filter((r) => r.currentAction === a).length;
  return {
    new: rows.filter((r) => r.researchDate === today).length,
    bullish: live.filter((r) => r.direction === "bullish").length, bearish: live.filter((r) => r.direction === "bearish").length,
    monitoring: live.filter((r) => r.monitoring.startsWith("Monitored") || r.status === "triggered").length,
    awaiting: live.filter((r) => r.status === "open").length,
    hold: act("HOLD") + act("TRAIL SL"), add: act("ADD"), partial: act("PARTIAL EXIT"), exit: act("EXIT") + act("REVERSAL CONFIRMED"),
    invalidated: rows.filter((r) => ["not_triggered", "expired", "cancelled", "failed"].includes(r.status) || r.currentAction === "REVERSAL CONFIRMED").length,
  };
}

export function parseFilters(sp: Record<string, string | string[] | undefined>): Filters {
  const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);
  const section = SECTIONS.some(([id]) => id === one(sp.section)) ? (one(sp.section) as SectionId) : "overview";
  const asset = ASSET_TABS.some(([id]) => id === one(sp.asset)) ? (one(sp.asset) as AssetTab) : "all";
  const horizon = HORIZONS.some(([id]) => id === one(sp.horizon)) ? (one(sp.horizon) as HorizonId) : null;
  return { section, asset, horizon };
}

/** Row action links. Every target exists; nothing here places a trade. */
export function rowLinks(r: Row) {
  const chart = `/charts?symbol=${encodeURIComponent(r.chartSymbol)}&tf=${r.horizon === "intraday" || r.horizon === "scalping" ? "15m" : "1D"}&rec=${r.id}`;
  const research = r.asset === "options" ? `/agent/xintelligence/options?symbol=${encodeURIComponent(r.underlying)}` : r.asset === "futures" ? `/agent/xintelligence/futures?symbol=${encodeURIComponent(r.underlying)}` : `/agent/xintelligence?symbol=${encodeURIComponent(r.underlying)}`;
  return [
    { id: "research", label: "Open Full Research", href: research },
    { id: "chart", label: "Open in XChart", href: chart },
    { id: "technical", label: "Technical Reasoning", href: `/agent/xintelligence/technical?symbol=${encodeURIComponent(r.underlying)}` },
    { id: "quant", label: "Quantitative Analysis", href: `/agent/xintelligence/xrisk?symbol=${encodeURIComponent(r.underlying)}` },
    { id: "history", label: "History", href: `/agent/archive?instrument=${encodeURIComponent(r.underlying)}&date=${r.researchDate}&rec=${r.id}#rec-${r.id}` },
    ...(r.asset === "options" ? [{ id: "greeks", label: "Greeks / Payoff", href: `/agent?symbol=${encodeURIComponent(r.underlying)}` }] : []),
    { id: "watch", label: "Add to Watchlist", href: "/ai-intelligence/monitor" },
    { id: "track", label: "Track Position", href: r.asset === "equity" ? "/ai-intelligence/equity" : "/agent" },
    { id: "paper", label: "Paper Trading", href: "/ai-intelligence/paper" },
  ];
}
