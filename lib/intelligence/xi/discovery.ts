/**
 * XI.25A.03–04 autonomous discovery (pure). Universe → specialist analysis (the existing XI agents, unchanged) →
 * one normalised candidate per opportunity → qualification → archive record. No new analysis engine: every level,
 * vote and verification here comes from the specialist brief it was read from.
 *
 * A candidate is archived only when it is QUALIFIED with complete levels: an entry, a stop (or thesis invalidation)
 * and at least one target, and the specialist's verification has no blocking issue. Levels are withheld by the
 * specialists while actionable recommendations are off; such a candidate is counted as "withheld", never archived
 * with invented levels.
 */
import type { NewRecommendation } from "../../agent/archive/model.ts";
import type { AssetOpportunity } from "./asset-core.ts";
import type { EquityBrief, Opportunity as EquityOpportunity } from "./equity-research.ts";
import type { FuturesBrief, FuturesOpportunity } from "./futures-research.ts";
import type { OptionsBrief } from "./options-research.ts";
import { TradingCalendar } from "../../xchart-sdk/calendar/index.ts";

export const DISCOVERY_VERSION = "xi-discovery/2026-12 (XI.25A.03)";

export const LANES = {
  equity: { label: "Equity (swing and positional)", agent: "equity", assetClass: "equity", universe: "NIFTY Total Market constituents (every NIFTY index member)" },
  investment: { label: "Long- and medium-term investment", agent: "investment", assetClass: "equity", universe: "NIFTY Total Market constituents (every NIFTY index member)" },
  index_option: { label: "Index options", agent: "options", assetClass: "option", universe: "Index option underlyings in the contract master" },
  stock_option: { label: "Stock options", agent: "options", assetClass: "option", universe: "Stock option underlyings in the contract master" },
  index_future: { label: "Index futures", agent: "futures", assetClass: "future", universe: "Index future underlyings in the contract master" },
  stock_future: { label: "Stock futures", agent: "futures", assetClass: "future", universe: "Stock future underlyings in the contract master" },
  commodity: { label: "Commodity", agent: "commodity", assetClass: "commodity", universe: "XI.11 commodity list" },
  forex: { label: "Forex (NSE currency derivatives)", agent: "forex", assetClass: "forex", universe: "XI.12 currency pairs" },
  crypto: { label: "Crypto (Delta Exchange perpetuals)", agent: "crypto", assetClass: "crypto", universe: "XI.13 crypto list" },
} as const satisfies Record<string, { label: string; agent: NewRecommendation["agent"]; assetClass: NewRecommendation["assetClass"]; universe: string }>;
export type Lane = keyof typeof LANES;
export const LANE_IDS = Object.keys(LANES) as Lane[];

/**
 * XI.25A.05 rate limits: the least time between two analyses in a lane. Options call the broker's option chain
 * (Dhan allows one chain request every three seconds); crypto calls Delta Exchange's public API. Lanes on the
 * platform's own stored data are not paced.
 */
export const LANE_PACE_MS: Record<Lane, number> = { equity: 0, investment: 0, index_option: 3_000, stock_option: 3_000, index_future: 0, stock_future: 0, commodity: 0, forex: 0, crypto: 1_000 };
/** Consecutive failures after which a lane is paused for the rest of a tick (its provider is likely down). */
export const LANE_FAILURE_BREAK = 3;

/**
 * When a lane runs. NSE, MCX and CDS lanes run on NSE trading days only, one run per session; on a closed day they
 * do not open a run (a re-scan would only repeat the last session's data) and the next trading day is named.
 * Crypto trades around the clock: one run per calendar day.
 */
export function laneSchedule(lane: Lane, now: Date, cal = new TradingCalendar("NSE")): { open: boolean; sessionDate: string; note: string | null; next: string | null } {
  const t = Math.floor(now.getTime() / 1000), date = cal.localDate(t);
  if (lane === "crypto") return { open: true, sessionDate: date, note: null, next: null };
  if (cal.isTradingDay(date)) return { open: true, sessionDate: date, note: cal.dayStatus(date).status === "unknown" ? "Holiday list not loaded: a weekday holiday cannot be ruled out." : null, next: null };
  let next: string | null = null;
  for (let k = 1, d = t; k <= 15; k++) { d += 86_400; const x = cal.localDate(d); if (cal.isTradingDay(x)) { next = x; break; } }
  const st = cal.dayStatus(date);
  return { open: false, sessionDate: date, note: `Market closed on ${date}${st.reason ? ` (${st.reason})` : ""}; the lane resumes on ${next ?? "the next trading day"}.`, next };
}

export type Outcome = "qualified" | "withheld" | "watch" | "rejected" | "insufficient";

/** One opportunity from a specialist, in one shape for every asset class. */
export type Candidate = {
  lane: Lane; instrument: string; underlying: string; horizon: string; side: "LONG" | "SHORT" | null; action: string;
  status: "qualified" | "watch" | "not-qualified" | "insufficient";
  /** Verified price of the analysed instrument (premium for options) and when it was read. */
  price: number | null; priceAt: string | null;
  entry: number | null; entryZone: { low: number; high: number } | null; entryTrigger: string | null;
  stop: number | null; invalidation: string[]; targets: { label: string; price: number }[];
  exits: { partial: string | null; trailing: string | null; final: string | null; time: string | null; expiry: string | null };
  rewardRisk: number | null;
  sizing: { quantity: number | null; lots: number | null; capital: number | null; maxLoss: number | null; costs: number | null } | null;
  contract: { id: string; expiry: string | null; lot: number | null; strike?: number; right?: "CE" | "PE"; underlyingStop?: number | null } | null;
  /** Options only: premium, Greeks, IV, OI, liquidity, breakeven and payoff facts as the options agent computed them. */
  option: Record<string, unknown> | null;
  /** Long-term only: accumulation range, valuation scenarios. */
  investment: { accumulation: { low: number; high: number } | null; scenarios: { bear: number | null; base: number | null; bull: number | null } | null } | null;
  thesis: string; supporting: string[]; contradicting: string[]; unmet: string[];
  blocking: string[]; chart: string | null; strategy: string;
  /** The specialist's one-line verdict (positioning, lean and the conditions still pending), when it gives one. */
  verdict?: string | null;
};

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const levelsComplete = (c: Candidate) => c.entry !== null && (c.stop !== null || c.invalidation.length > 0) && c.targets.length > 0;

/** What the pipeline does with a candidate. */
export function outcome(c: Candidate): { outcome: Outcome; reason: string } {
  if (c.blocking.length) return { outcome: "rejected", reason: `Verification blocks the data: ${c.blocking[0]}` };
  if (c.status === "insufficient") return { outcome: "insufficient", reason: c.unmet[0] ?? "Not enough data." };
  if (c.status === "not-qualified") return { outcome: "rejected", reason: c.verdict ?? c.unmet[0] ?? "No qualified setup." };
  if (c.status === "watch") return { outcome: "watch", reason: c.verdict ?? c.unmet[0] ?? "Conditions not yet met." };
  if (!c.side) return { outcome: "rejected", reason: "No direction." };
  if (!levelsComplete(c)) return { outcome: "withheld", reason: "Qualified, but the levels are withheld (this agent's recommendation gate is off), so it is not archived." };
  return { outcome: "qualified", reason: c.thesis };
}

/** The best outcome of an instrument's candidates, for coverage counts (qualified > withheld > watch > rejected > insufficient). */
export function instrumentOutcome(cs: Candidate[]): Outcome {
  const rank: Outcome[] = ["qualified", "withheld", "watch", "rejected", "insufficient"];
  return cs.map((c) => outcome(c).outcome).sort((a, b) => rank.indexOf(a) - rank.indexOf(b))[0] ?? "insufficient";
}

/**
 * Slot = lane, instrument and horizon; idea = the side. A later scan with revised levels is a REAFFIRMED event on the
 * same recommendation (its original row never changes); the opposite side supersedes an untriggered one.
 */
export const dedupeKey = (c: Candidate) => `xi|${c.lane}|${c.instrument}|${c.horizon}#${c.side ?? "-"}`;

export function toRecommendation(c: Candidate, marketDataAt: string | null): NewRecommendation {
  const lane = LANES[c.lane];
  return {
    agent: lane.agent, source: "xi_discovery", dedupeKey: dedupeKey(c), assetClass: lane.assetClass,
    instrument: c.instrument, underlying: c.underlying, strategy: c.strategy, strategyVersion: DISCOVERY_VERSION, horizon: c.horizon, action: c.action,
    entry: c.entry, stopLoss: c.stop, targets: c.targets.map((t) => t.price), underlyingStop: c.contract?.underlyingStop ?? null, conviction: null,
    reason: c.thesis,
    original: {
      lane: c.lane, side: c.side, price: c.price, priceAt: c.priceAt, entryZone: c.entryZone, entryTrigger: c.entryTrigger, invalidation: c.invalidation,
      targets: c.targets, exits: c.exits, rewardRisk: c.rewardRisk, sizing: c.sizing, contract: c.contract, option: c.option, investment: c.investment,
      supporting: c.supporting, contradicting: c.contradicting, chart: c.chart,
    },
    dataSnapshot: { price: c.price, priceAt: c.priceAt, unmet: c.unmet },
    risk: { rewardRisk: c.rewardRisk, sizing: c.sizing, stop: c.stop, invalidation: c.invalidation },
    chartSnapshot: c.chart ? { url: c.chart } : null,
    marketDataAt, mode: "research", expiry: c.contract?.expiry ?? null,
  };
}

/**
 * XI.25A.10 historical replay. A replay runs only in a labelled test environment (XI_REPLAY_ENV=1) and only at a time
 * after the newest stored session, because the engines read every stored bar: an earlier replay time would see future
 * bars. Its records carry a separate dedupe key and an explicit label, so they can never be mistaken for, or collide
 * with, a live recommendation.
 */
export const REPLAY_LABEL = "Historical replay (XI.25A.10): test environment, not a live recommendation";
export function asReplay(r: NewRecommendation, at: Date): NewRecommendation {
  return { ...r, dedupeKey: `replay|${r.dedupeKey}`, reason: `[REPLAY] ${r.reason}`, original: { ...(r.original as Record<string, unknown>), replay: { at: at.toISOString(), label: REPLAY_LABEL } } };
}

/** Lanes a replay can run: crypto prices come only from Delta's live endpoints, so a past replay time has no crypto data. */
export const REPLAYABLE_LANES: Lane[] = (Object.keys(LANES) as Lane[]).filter((l) => l !== "crypto");

/** Refuses a replay time that would let the engines see bars after it (the latest stored session must be before it). */
export function replayRefusal(at: Date, latestSession: string | null, env: Record<string, string | undefined>): string | null {
  if (env.XI_REPLAY_ENV !== "1") return "Historical replay runs only in a labelled test environment (XI_REPLAY_ENV=1), never in production.";
  if (!Number.isFinite(at.getTime())) return "Give the replay time as an ISO timestamp.";
  if (!latestSession) return "No stored session to replay.";
  // The session's end-of-day files exist from 15:30 IST (10:00 UTC); a replay before that would read the closing bar early.
  const close = Date.parse(`${latestSession}T10:00:00Z`);
  if (at.getTime() < close) return `The replay time must be after the close of the newest stored session (${latestSession} 15:30 IST): the engines read every stored bar, so an earlier time would see the future.`;
  return null;
}

// ---------- specialists → candidates ----------

const HORIZON_LANE = (h: string): Lane => (h === "long-term" || h === "medium-term" ? "investment" : "equity");

export function fromEquity(b: EquityBrief): Candidate[] {
  return b.opportunities.map((o: EquityOpportunity): Candidate => {
    const lane = HORIZON_LANE(o.horizon);
    const zone = o.entryZone;
    const entry = zone ? Math.round(((zone.low + zone.high) / 2) * 100) / 100 : null;
    return {
      lane, instrument: `NSE:${b.symbol}`, underlying: b.symbol, horizon: o.horizon, side: o.direction === "long" ? "LONG" : null, action: o.direction === "long" ? "BUY" : "NO TRADE",
      status: o.status, price: b.price, priceAt: b.priceTime,
      entry, entryZone: zone, entryTrigger: o.entryTrigger, stop: o.stop, invalidation: o.invalidation,
      targets: o.targets.map((t) => ({ label: t.label, price: t.price })),
      exits: { partial: o.targets.length > 1 ? `Book part at ${o.targets[0].label}.` : null, trailing: o.risk?.trailing ?? null, final: o.targets.at(-1) ? `Exit at ${o.targets.at(-1)!.label}.` : null, time: o.risk?.timeExit ?? null, expiry: null },
      rewardRisk: o.risk?.rewardRisk ?? null,
      sizing: o.risk ? { quantity: o.risk.quantity, lots: null, capital: o.risk.capital, maxLoss: o.risk.maxLoss, costs: o.risk.costs } : null,
      contract: null, option: null,
      investment: lane === "investment" ? { accumulation: zone, scenarios: o.valuationScenarios } : null,
      thesis: o.thesis, supporting: o.supporting, contradicting: o.contradicting, unmet: o.unmet, verdict: o.outcome,
      blocking: b.verification.blocking, chart: b.chartUrl, strategy: o.thesisKind === "fundamental" ? "valuation" : "technical",
    };
  });
}

const futuresExits = (o: { trailing: string | null; holding: string; targets: { label: string }[] }, expiry: string | null) => ({
  partial: o.targets.length > 1 ? `Book part at ${o.targets[0].label}.` : null, trailing: o.trailing, final: o.targets.at(-1) ? `Exit at ${o.targets.at(-1)!.label}.` : null,
  time: o.holding, expiry: expiry ? `Exit or roll before the ${expiry} expiry.` : null,
});

export function fromFutures(b: FuturesBrief): Candidate[] {
  const lane: Lane = b.assetClass === "index" ? "index_future" : "stock_future";
  return b.opportunities.map((o: FuturesOpportunity): Candidate => ({
    lane, instrument: o.contract ? `NFO:${o.contract.id}` : `NFO:${b.underlying}-FUT`, underlying: b.underlying, horizon: o.horizon, side: o.side, action: o.side === "LONG" ? "BUY" : o.side === "SHORT" ? "SELL" : "NO TRADE",
    status: o.status, price: b.contracts[0]?.price ?? null, priceAt: b.spotTime,
    entry: o.entryTrigger, entryZone: o.entryZone, entryTrigger: o.entryTrigger !== null ? `A completed candle beyond ${o.entryTrigger}.` : null,
    stop: o.stop, invalidation: o.reversal, targets: o.targets, exits: futuresExits(o, o.contract?.expiry ?? null), rewardRisk: o.rewardRisk,
    sizing: o.sizing ? { quantity: o.sizing.quantity, lots: o.sizing.lots, capital: null, maxLoss: o.sizing.plannedRisk, costs: o.perLot?.costs ?? null } : null,
    contract: o.contract ? { id: o.contract.id, expiry: o.contract.expiry, lot: o.contract.lot } : null, option: null, investment: null,
    thesis: o.thesis, supporting: o.supporting, contradicting: o.contradicting, unmet: [...o.unmet, ...(o.margin.verified ? [] : [o.margin.note])].slice(0, 6), verdict: o.outcome,
    blocking: b.verification.blocking, chart: b.chartUrls.derivatives, strategy: "trend-following futures",
  }));
}

/** Commodity, forex and crypto share the XI.11 asset core. */
export function fromAsset(lane: "commodity" | "forex" | "crypto", symbol: string, opportunities: readonly AssetOpportunity[], blocking: string[], chart: string | null, price: number | null, priceAt: string | null): Candidate[] {
  const venue = lane === "crypto" ? "DELTA" : lane === "forex" ? "CDS" : "MCX";
  return opportunities.map((o): Candidate => ({
    lane, instrument: `${venue}:${o.contract?.id ?? symbol}`, underlying: symbol, horizon: o.horizon, side: o.side, action: o.side === "LONG" ? "BUY" : o.side === "SHORT" ? "SELL" : "NO TRADE",
    status: o.status, price, priceAt,
    entry: o.entryTrigger, entryZone: o.entryZone, entryTrigger: o.entryTrigger !== null ? `A completed candle beyond ${o.entryTrigger}.` : null,
    stop: o.stop, invalidation: o.reversal, targets: o.targets, exits: futuresExits(o, o.contract?.expiry ?? null), rewardRisk: o.rewardRisk,
    sizing: o.sizing ? { quantity: null, lots: o.sizing.lots, capital: null, maxLoss: o.sizing.plannedRisk, costs: null } : null,
    contract: o.contract ? { id: o.contract.id, expiry: o.contract.expiry, lot: o.contract.lot } : null, option: null, investment: null,
    thesis: o.thesis, supporting: o.supporting, contradicting: o.contradicting, unmet: [...o.unmet, ...(o.margin.verified ? [] : [o.margin.note])].slice(0, 6),
    blocking, chart, strategy: "multi-timeframe trend",
  }));
}

/** The options agent's selected contract (one per underlying and horizon). Levels are premiums; the underlying's are kept too. */
export function fromOptions(b: OptionsBrief): Candidate[] {
  const r = b.recommendation, sel = b.selected;
  if (!r || !sel) return [{
    lane: b.kind === "index" ? "index_option" : "stock_option", instrument: `NFO:${b.underlying}`, underlying: b.underlying, horizon: b.horizon, side: null, action: "NO TRADE",
    status: b.spot === null ? "insufficient" : "not-qualified", price: b.spot, priceAt: b.chainTime, entry: null, entryZone: null, entryTrigger: null, stop: null, invalidation: [], targets: [],
    exits: { partial: null, trailing: null, final: null, time: null, expiry: null }, rewardRisk: null, sizing: null, contract: null, option: null, investment: null,
    thesis: b.selectionRule, supporting: [], contradicting: [], unmet: [["No contract passed the options agent's selection rule.", ...(b.noSelectionWhy ?? [])].join(" ")], blocking: b.verification.blocking, chart: b.views.underlying, strategy: "long option",
  }];
  const o = r.option, q = r.quant, c = sel.candidate;
  const entry = o.entryPremium ? Math.round(((o.entryPremium.low + o.entryPremium.high) / 2) * 100) / 100 : null;
  const targets = [o.t1, o.t2].map((p, i) => (num(p) === null ? null : { label: `Premium T${i + 1}`, price: p as number })).filter((x): x is { label: string; price: number } => x !== null);
  return [{
    lane: b.kind === "index" ? "index_option" : "stock_option", instrument: `NFO:${o.id}`, underlying: b.underlying, horizon: b.horizon, side: "LONG", action: `BUY ${o.right}`,
    status: r.status, price: o.premium, priceAt: b.chainTime,
    entry, entryZone: o.entryPremium, entryTrigger: r.underlying.entryTrigger, stop: o.premiumStop,
    invalidation: r.underlying.invalidation !== null ? [`${b.underlying} ${o.right === "CE" ? "below" : "above"} ${r.underlying.invalidation} (underlying invalidation).`] : [],
    targets, exits: { partial: targets.length > 1 ? "Book part at premium T1." : null, trailing: o.trailing, final: targets.at(-1) ? `Exit at ${targets.at(-1)!.label}.` : null, time: o.timeExit, expiry: `Exit before ${o.expiry}: ${q.worthlessIf}` },
    rewardRisk: q.rewardRisk,
    sizing: { quantity: q.lots !== null && o.lot !== null ? q.lots * o.lot : null, lots: q.lots, capital: q.capitalRequired, maxLoss: q.maxRiskPerLot !== null && q.lots !== null ? Math.round(q.maxRiskPerLot * q.lots * 100) / 100 : null, costs: q.costsPerLot },
    contract: { id: o.id, expiry: o.expiry, lot: o.lot, strike: o.strike, right: o.right, underlyingStop: r.underlying.stop },
    option: {
      underlyingPrice: r.underlying.price, underlyingTargets: [r.underlying.t1, r.underlying.t2, r.underlying.t3], bid: o.bid, ask: o.ask, spreadPct: c.spreadPct,
      iv: c.iv, ivSource: c.ivSource, delta: c.delta, gamma: c.gamma, theta: c.theta, vega: c.vega, rho: c.rho, greeksSource: c.greeksSource,
      oi: c.oi, oiChange: c.oiChange, volume: c.volume, maxRiskPerLot: q.maxRiskPerLot, breakeven: q.breakevenAtExpiry, intrinsic: q.intrinsic, extrinsic: q.extrinsic,
      payoff: b.payoff, why: sel.why,
    },
    investment: null,
    thesis: `Buy ${b.underlying} ${o.strike} ${o.right} ${o.expiry}: ${sel.why[0] ?? b.selectionRule}`, supporting: r.supporting, contradicting: r.contradicting, unmet: r.unmet, verdict: r.outcome,
    blocking: b.verification.blocking, chart: b.views.contract ?? b.views.underlying, strategy: "long option",
  }];
}

/** Coverage counts for a set of instrument outcomes. */
export function coverage(outcomes: Outcome[]) {
  const n = (o: Outcome) => outcomes.filter((x) => x === o).length;
  return { scanned: outcomes.length, qualified: n("qualified"), withheld: n("withheld"), watch: n("watch"), rejected: n("rejected") + n("insufficient") };
}
