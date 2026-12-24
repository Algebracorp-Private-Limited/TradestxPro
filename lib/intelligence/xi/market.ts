/**
 * XI.05 Autonomous Market Intelligence (pure). Turns the existing engines' outputs into a market brief:
 *   - the market regime in the programme's ten classes, mapped from the regime engine (no second classifier);
 *   - sector rotation quadrants from relative performance against NIFTY 50;
 *   - an opportunity board per horizon, which always produces research: when nothing qualifies, the watchlist
 *     candidates are listed with the confirmation conditions that remain unsatisfied.
 * Sources without a licensed feed (economic calendar, announcements, earnings, news, global markets, institutional
 * flows) are reported as unavailable, never estimated.
 */
import type { SetupStatus } from "../core/types.ts";
import { TIME_EXIT_SESSIONS as TIME_EXIT, type EquitySetup, type Horizon } from "../equity/setup.ts";
import type { Regime } from "../technical/regime.ts";
import type { Perf } from "../../market/indices.ts";

export const MARKET_REGIMES = [
  "Strong bullish", "Moderate bullish", "Strong bearish", "Moderate bearish", "Range-bound", "Consolidation",
  "Volatility expansion", "Volatility contraction", "Event-driven", "Uncertain",
] as const;
export type MarketRegime = (typeof MARKET_REGIMES)[number];

export type MarketClassification = {
  regime: MarketRegime;
  /** Every class whose conditions hold (the primary first), e.g. a strong trend that is also expanding in volatility. */
  also: MarketRegime[];
  basis: string;
  engineLabel: string;
  flags: string[];
};

const TREND: Partial<Record<Regime["primary"], MarketRegime>> = {
  "Strong bullish trend": "Strong bullish", "Moderate bullish trend": "Moderate bullish",
  "Strong bearish trend": "Strong bearish", "Moderate bearish trend": "Moderate bearish",
  Breakout: "Moderate bullish", Breakdown: "Moderate bearish",
};
const RANGE: Partial<Record<Regime["primary"], MarketRegime>> = {
  "Sideways market": "Range-bound", "Mean-reversion regime": "Range-bound",
  "Low-volatility consolidation": "Consolidation", "High-volatility consolidation": "Consolidation",
};

/**
 * Maps the regime engine's label and flags onto the programme's ten classes. A trend keeps its class; a range or an
 * uncertain market takes a volatility class when the engine flags expansion or contraction. "Event-driven" needs a
 * known scheduled event, so without an events calendar it is never assigned and the brief says so.
 */
export function classifyMarket(r: Regime): MarketClassification {
  const flags = [...r.flags];
  const exp = flags.includes("Volatility expansion"), con = flags.includes("Volatility contraction");
  const event = flags.includes("Event-driven market") || r.primary === "Event-driven uncertainty";
  let regime: MarketRegime;
  let basis: string;
  const trend = TREND[r.primary], range = RANGE[r.primary];
  if (trend) {
    regime = trend;
    basis = r.primary === "Breakout" || r.primary === "Breakdown" ? `${r.primary} of the 20-session range` : `trend direction ${r.direction.toFixed(2)} (−1…1), ADX ${r.metrics.adx ?? "—"}`;
  } else if (event) {
    regime = "Event-driven"; basis = "a scheduled event in the horizon";
  } else if (exp) {
    regime = "Volatility expansion"; basis = `no clear trend while ATR expands (${r.primary.toLowerCase()})`;
  } else if (con && range) {
    regime = "Volatility contraction"; basis = `no clear trend while ATR contracts (${r.primary.toLowerCase()})`;
  } else if (range) {
    regime = range; basis = r.primary;
  } else {
    regime = "Uncertain"; basis = "trend, momentum and range evidence conflict";
  }
  const also = new Set<MarketRegime>([regime]);
  if (exp) also.add("Volatility expansion");
  if (con) also.add("Volatility contraction");
  if (range) also.add(range);
  if (event) also.add("Event-driven");
  return { regime, also: [...also], basis, engineLabel: r.primary, flags };
}

export type Quadrant = "Leading" | "Weakening" | "Improving" | "Lagging";
export type SectorRotationRow = { key: string; perf1w: number | null; perf1m: number | null; rs1w: number | null; rs1m: number | null; quadrant: Quadrant | null };

/**
 * Rotation quadrants from relative performance against the benchmark (a relative-rotation reading, not a forecast):
 * one-month relative strength above zero and one-week above zero is Leading; one-month above but one-week below is
 * Weakening; one-month below but one-week above is Improving; both below is Lagging.
 */
export function sectorRotation(rows: { key: string; perf: Perf }[], benchmark: string): { benchmark: string; rows: SectorRotationRow[] } {
  const b = rows.find((r) => r.key === benchmark)?.perf;
  const rel = (a: number | null, x: number | null | undefined) => (a === null || x === null || x === undefined ? null : Math.round((a - x) * 100) / 100);
  const out = rows.filter((r) => r.key !== benchmark).map((r): SectorRotationRow => {
    const rs1w = rel(r.perf["1w"], b?.["1w"]), rs1m = rel(r.perf["1m"], b?.["1m"]);
    const quadrant: Quadrant | null = rs1w === null || rs1m === null ? null : rs1m > 0 ? (rs1w > 0 ? "Leading" : "Weakening") : rs1w > 0 ? "Improving" : "Lagging";
    return { key: r.key, perf1w: r.perf["1w"], perf1m: r.perf["1m"], rs1w, rs1m, quadrant };
  });
  out.sort((x, y) => (y.rs1m ?? -Infinity) - (x.rs1m ?? -Infinity));
  return { benchmark, rows: out };
}

/** The programme's opportunity classes and the engine horizon each is researched with. */
export const OPPORTUNITY_CLASSES = [
  { id: "investment", label: "Investment", horizon: "short-term-investment" },
  { id: "swing", label: "Swing trading", horizon: "swing" },
  { id: "positional", label: "Positional trading", horizon: "positional" },
  { id: "intraday", label: "Intraday trading", horizon: "intraday" },
  { id: "scalping", label: "Scalping", horizon: "scalping" },
  { id: "hedging", label: "Hedging", horizon: null },
  { id: "strategy", label: "Strategy trading", horizon: null },
] as const satisfies readonly { id: string; label: string; horizon: Horizon | null }[];
export type OpportunityClass = (typeof OPPORTUNITY_CLASSES)[number]["id"];

const QUALIFIED: SetupStatus[] = ["ENTER IF CONFIRMED", "WAIT FOR CONFIRMATION"];
const STATUS_RANK: Partial<Record<SetupStatus, number>> = { "ENTER IF CONFIRMED": 0, "WAIT FOR CONFIRMATION": 1, WATCHLIST: 2 };

export type Candidate = {
  symbol: string; name: string; sector: string | null; status: SetupStatus; setup: string; direction: "long" | "short" | null;
  score: number | null; rewardRisk: number | null;
  /** Conditions still to be satisfied before the setup would qualify (confirmation trigger, the engine's reasons). */
  unmet: string[];
};
export type OpportunityBoard = {
  id: OpportunityClass; label: string; horizon: Horizon | null;
  scanned: number; qualified: Candidate[]; watchlist: Candidate[];
  /** Set when the class cannot be researched with the platform's data, with the reason. */
  unavailable: string | null;
  note: string;
  /** Set when this board's candidates are the same as an earlier board's (see markRepeatedBoards). */
  repeats?: OpportunityClass;
};

const candidate = (s: EquitySetup): Candidate => ({
  symbol: s.symbol, name: s.name, sector: s.sector, status: s.status, setup: s.setup, direction: s.direction,
  score: s.score?.total ?? null, rewardRisk: s.rewardRisk,
  unmet: [...new Set([...(s.confirmation ? [`Confirmation: ${s.confirmation}`] : []), ...s.reasonsToAvoid])].slice(0, 6),
});

/**
 * One horizon's board from the equity engine's setups. Qualified setups are those the engine rates ENTER IF CONFIRMED
 * or WAIT FOR CONFIRMATION; the rest of the WATCHLIST setups are candidates with their unmet conditions. If every setup
 * is INSUFFICIENT DATA for the same reason (intraday horizons without intraday bars), the class is unavailable.
 */
export function equityBoard(id: OpportunityClass, setups: EquitySetup[], top = 10): OpportunityBoard {
  const cls = OPPORTUNITY_CLASSES.find((c) => c.id === id)!;
  const rank = (a: EquitySetup, b: EquitySetup) => (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9) || (b.score?.total ?? -1) - (a.score?.total ?? -1);
  const sorted = [...setups].sort(rank);
  const qualified = sorted.filter((s) => QUALIFIED.includes(s.status)).slice(0, top).map(candidate);
  const watchlist = sorted.filter((s) => s.status === "WATCHLIST").slice(0, top).map(candidate);
  const insufficient = setups.filter((s) => s.status === "INSUFFICIENT DATA");
  const reasons = [...new Set(insufficient.map((s) => s.reasonsToAvoid[0] ?? s.missing[0] ?? "insufficient data"))];
  const unavailable = setups.length > 0 && insufficient.length === setups.length && reasons.length === 1 ? reasons[0] : null;
  const note = unavailable ? `Not researched: ${unavailable}.`
    : qualified.length ? `${qualified.length} setup(s) qualify; each still needs its confirmation before any entry.`
    : watchlist.length ? `No setup qualifies. ${watchlist.length} watchlist candidate(s) are shown with the conditions that remain unsatisfied.`
    : `No setup qualifies and none is close enough for the watchlist among ${setups.length} instrument(s).`;
  return { id, label: cls.label, horizon: cls.horizon, scanned: setups.length, qualified, watchlist, unavailable, note };
}

/**
 * The equity engine uses one setup rule set for the daily-bar horizons; they differ in the time exit (and a swing-only
 * mean-reversion rule). A board whose candidates repeat an earlier board says so, instead of looking independent.
 */
export function markRepeatedBoards(boards: OpportunityBoard[]): OpportunityBoard[] {
  const key = (b: OpportunityBoard) => JSON.stringify([b.qualified.map((c) => [c.symbol, c.status]), b.watchlist.map((c) => [c.symbol, c.status])]);
  const seen = new Map<string, OpportunityBoard>();
  return boards.map((b) => {
    if (b.unavailable || (!b.qualified.length && !b.watchlist.length)) return b;
    const first = seen.get(key(b));
    if (!first) { seen.set(key(b), b); return b; }
    return { ...b, repeats: first.id, note: `${b.note} Same candidates as ${first.label}: the equity engine applies one rule set to the daily-bar horizons, which differ in the time exit (${b.horizon ? `${TIME_EXIT[b.horizon] ?? "—"} sessions here` : ""}). Horizon-specific rules arrive with multi-timeframe analysis (XI.06).` };
  });
}

export type StrategyIdea = { name: string; view: string; score: number | null; maxLoss: number | null; note: string };
export type StrategyBoard = { id: "hedging" | "strategy"; label: string; underlying: string | null; ideas: StrategyIdea[]; unavailable: string | null; note: string };

export function strategyBoard(id: "hedging" | "strategy", underlying: string | null, ideas: StrategyIdea[], unavailable: string | null): StrategyBoard {
  const label = OPPORTUNITY_CLASSES.find((c) => c.id === id)!.label;
  const note = unavailable ? `Not researched: ${unavailable}.`
    : ideas.length ? `${ideas.length} structure(s) ranked on the ${underlying} chain. Ranks order the evidence; they are not probabilities, and end-of-day chains are research for the next session.`
    : `No structure could be evaluated on the ${underlying} chain.`;
  return { id, label, underlying, ideas, unavailable, note };
}

/** Research areas with no licensed or entitled source on the platform: listed, never estimated. */
export const UNAVAILABLE_SOURCES = [
  { id: "economic-calendar", label: "Economic calendar", reason: "No economic-calendar source is configured (MKT-21); events are never typed in or estimated." },
  { id: "announcements", label: "Corporate announcements", reason: "Needs NSE/BSE announcement data under terms that allow showing it; none is configured (MKT-20)." },
  { id: "earnings", label: "Earnings", reason: "No results calendar or earnings feed is configured, so earnings dates are unknown and event risk cannot be ruled out." },
  { id: "news", label: "Relevant stock news", reason: "No licensed news source with redistribution rights is configured (MKT-18)." },
  { id: "global", label: "Global market developments", reason: "No licensed feed for overseas indices, rates, commodities or currencies is configured." },
  { id: "flows", label: "Institutional flows", reason: "FII/DII flow data is not ingested; NSE publishes it, but its use terms need confirming before it is shown." },
  { id: "events", label: "Material upcoming events", reason: "No events calendar, so the market is never classified as event-driven and event risk is unknown." },
] as const;

/** Asset classes the scan covers, and why the others are not scanned. */
export const SCAN_COVERAGE = [
  { assetClass: "NSE cash equities", scanned: true, detail: "NIFTY 50 constituents through the equity engine, per horizon." },
  { assetClass: "Index options", scanned: true, detail: "NIFTY chain (owner's broker session or NSE bhavcopy) through the strategy engine." },
  { assetClass: "Stock and index futures", scanned: false, detail: "Researched per instrument by the Futures agent; a futures-wide scan is the market scanner's F&O stage." },
  { assetClass: "Commodities", scanned: false, detail: "No commodity data entitlement (XI.11)." },
  { assetClass: "Forex", scanned: false, detail: "No currency-derivatives entitlement (XI.12)." },
  { assetClass: "Crypto", scanned: false, detail: "No verified data source; legal review pending (XI.13)." },
] as const;
