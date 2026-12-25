/**
 * XI.20 Immutable recommendation archive: the pure rules (no database, no I/O).
 *
 * An archived recommendation is the ORIGINAL idea as the agent first produced it (or as the owner logged it, when a
 * position or holding was logged without an agent idea). Nothing about it is ever changed. Every later decision is an
 * append-only event with its own version number, linked to the original ID. Status, latest levels and outcome shown in
 * the archive are DERIVED from the events here; the stored rows stay as written.
 *
 * Execution honesty (archive rules 7–9):
 * - The agent has no broker fills. A recommendation counts as triggered only when the owner logs a position or holding
 *   for it (`owner_recorded`, unverified), when a paper fill exists (`simulated`) or when a verified broker fill exists
 *   (`verified`; impossible while live execution is disabled).
 * - Untriggered ideas are archived as NOT_TRIGGERED or EXPIRED and are never counted as trades.
 * - Outcomes (profit, loss) exist only for recommendations with a recorded exit.
 */

export const ARCHIVE_TABLES = ["agent_recommendations", "agent_recommendation_events", "agent_research_runs"] as const;

/** "futures" … "investment" and the xi_* sources need migration 019 (XI.25A.01). */
export type Agent = "options" | "equity" | "futures" | "commodity" | "forex" | "crypto" | "investment";
export type RecSource = "scan_signal" | "scan_strategy" | "scan_equity" | "owner_position" | "owner_holding" | "xi_discovery" | "xi_monitor";
export type AssetClass = "equity" | "option" | "option_strategy" | "future" | "commodity" | "forex" | "crypto";
export type Mode = "research" | "paper" | "live";
export type EventKind =
  | "ORIGINAL" | "REAFFIRMED" | "HOLD" | "TRAIL_SL" | "PARTIAL_EXIT" | "EXIT" | "AI_REVIEW"
  | "POSITION_LOGGED" | "POSITION_RETRACTED" | "LEVELS_EDITED" | "POSITION_CLOSED" | "NOT_TRIGGERED" | "EXPIRED" | "CANCELLED" | "FAILED"
  | "SUPERSEDED" | "CORRECTION"
  // Migration 019: the XI.18 monitor actions and lifecycle facts.
  | "ADD" | "REDUCE" | "HEDGE" | "REVERSAL_WARNING" | "REVERSAL_CONFIRMED" | "RE_ENTRY_WATCH" | "WAIT" | "NO_TRADE" | "DATA_INTERRUPTED"
  | "ENTRY_TRIGGERED" | "TARGET_HIT" | "STOP_HIT";
export type Execution = "none" | "owner_recorded" | "simulated" | "verified";
export type Outcome = "profit" | "loss" | "breakeven" | "not_triggered" | "expired" | "cancelled" | "failed";
/** Outcomes of a trade (need a logged position) and of a non-trade (impossible once a position was logged). */
/**
 * Positions logged against a recommendation that the owner has not since retracted (deleted as entered in error).
 * A retraction is itself an append-only event: the mistaken POSITION_LOGGED stays in the history, but it no longer
 * makes the recommendation triggered, counts as a trade, or blocks the untriggered sweep.
 */
export function activeLogged<E extends Pick<StoredEvent, "kind" | "positionRef">>(evs: E[]): E[] {
  const retracted = new Set(evs.filter((e) => e.kind === "POSITION_RETRACTED" && e.positionRef).map((e) => e.positionRef));
  return evs.filter((e) => e.kind === "POSITION_LOGGED" && !retracted.has(e.positionRef));
}

export const TRADE_OUTCOMES: ReadonlySet<Outcome> = new Set(["profit", "loss", "breakeven"]);
/**
 * Why a correction contradicts the recorded execution, or null when it is consistent. A correction may fix a result,
 * but it cannot turn a logged trade into a non-trade (or the reverse), and it cannot give a position that has not been
 * closed a realised result or exit price: the statistics would contradict each other.
 */
export function correctionConflict(outcome: Outcome | null | undefined, exitPrice: number | null | undefined, x: { logged: boolean; closed: boolean }): string | null {
  if (outcome && x.logged && !TRADE_OUTCOMES.has(outcome)) return "A position was logged for this recommendation, so its outcome must be profit, loss or breakeven.";
  if (outcome && !x.logged && TRADE_OUTCOMES.has(outcome)) return "No position was logged for this recommendation, so it cannot have a profit, loss or breakeven outcome.";
  if (((outcome && TRADE_OUTCOMES.has(outcome)) || (exitPrice !== null && exitPrice !== undefined)) && !x.closed)
    return "The position has not been closed. Close it first; a correction cannot give an open position a realised result or exit price.";
  return null;
}
export type Notification = "sent" | "not_sent" | "failed" | "disabled";

export const EVENT_LABEL: Record<EventKind, string> = {
  ORIGINAL: "Original recommendation", REAFFIRMED: "Re-affirmed by a later scan", HOLD: "HOLD", TRAIL_SL: "TRAIL SL",
  PARTIAL_EXIT: "PARTIAL EXIT", EXIT: "EXIT", AI_REVIEW: "AI review", POSITION_LOGGED: "Position logged by the owner",
  POSITION_RETRACTED: "Logged position deleted by the owner (entered in error)",
  LEVELS_EDITED: "Levels edited by the owner", POSITION_CLOSED: "Position closed", NOT_TRIGGERED: "Not triggered",
  EXPIRED: "Expired", CANCELLED: "Cancelled", FAILED: "Failed", SUPERSEDED: "Superseded", CORRECTION: "Correction",
  ADD: "ADD", REDUCE: "REDUCE", HEDGE: "HEDGE", REVERSAL_WARNING: "REVERSAL WARNING", REVERSAL_CONFIRMED: "REVERSAL CONFIRMED", RE_ENTRY_WATCH: "RE-ENTRY WATCH",
  WAIT: "WAIT", NO_TRADE: "NO TRADE", DATA_INTERRUPTED: "DATA INTERRUPTED", ENTRY_TRIGGERED: "Entry triggered", TARGET_HIT: "Target hit", STOP_HIT: "Stop hit",
};

/** Events after which the recommendation is finished (no more monitoring). */
export const TERMINAL: ReadonlySet<EventKind> = new Set(["POSITION_CLOSED", "NOT_TRIGGERED", "EXPIRED", "CANCELLED", "FAILED", "SUPERSEDED"]);

/** Version of the agent's rule set recorded with every recommendation (bump when rules/scoring change). */
export const OPTIONS_RULES_VERSION = "options-rules/2026-12 (XI.01)";
export const EQUITY_RULES_VERSION = "equity-rules/2026-12 (XI.01)";

/**
 * Entry windows: the number of further trading sessions, after the research day itself, in which an untriggered idea stays
 * open. Intraday ideas close with their research session; positional option ideas get one more session; equity and swing
 * ideas five; positional futures, commodity, forex and crypto ideas ten; long- and medium-term investment ideas twenty.
 */
export const ENTRY_WINDOW = { intraday: 0, positional: 1, equity: 5, positionalTrade: 10, investment: 20 } as const;

export type Levels = { entry?: number | null; stopLoss?: number | null; targets?: number[]; underlyingStop?: number | null };

export type NewRecommendation = {
  agent: Agent; source: RecSource; dedupeKey: string; assetClass: AssetClass; instrument: string; underlying: string;
  strategy: string; strategyVersion: string; horizon: string; action: string;
  entry: number | null; stopLoss: number | null; targets: number[]; underlyingStop: number | null; conviction: number | null;
  reason: string; original: unknown; dataSnapshot: unknown; indicatorSnapshot?: unknown; risk?: unknown; chartSnapshot?: unknown;
  marketDataAt?: string | null; aiProvider?: string | null; aiModel?: string | null; mode?: Mode;
  /** Expiry of the contract, for options (lets the sweep archive expired setups). */
  expiry?: string | null;
};

export type NewEvent = {
  kind: EventKind; reason: string; prevLevels?: Levels | null; newLevels?: Levels | null;
  prevConviction?: number | null; newConviction?: number | null; indicatorSnapshot?: unknown; marketDataAt?: string | null;
  aiProvider?: string | null; aiModel?: string | null; notification?: Notification | null; execution?: Execution;
  positionRef?: string | null; fills?: unknown; outcome?: Outcome | null; correctsEventId?: number | null; details?: unknown;
};

export type StoredRec = {
  id: number; userId: number; parentId: number | null; researchDate: string; createdAt: string; agent: Agent; source: RecSource;
  dedupeKey: string; assetClass: AssetClass; instrument: string; underlying: string; strategy: string; strategyVersion: string;
  horizon: string; action: string; entry: number | null; stopLoss: number | null; targets: number[]; underlyingStop: number | null;
  conviction: number | null; reason: string; original: unknown; dataSnapshot: unknown; indicatorSnapshot: unknown; risk: unknown;
  chartSnapshot: unknown; marketDataAt: string | null; aiProvider: string | null; aiModel: string | null; mode: Mode;
};

export type StoredEvent = {
  id: number; recId: number; version: number; at: string; eventDate: string; kind: EventKind; prevLevels: Levels | null;
  newLevels: Levels | null; prevConviction: number | null; newConviction: number | null; reason: string; indicatorSnapshot: unknown;
  marketDataAt: string | null; aiProvider: string | null; aiModel: string | null; notification: Notification | null;
  execution: Execution; positionRef: string | null; fills: unknown; outcome: Outcome | null; correctsEventId: number | null; details: unknown;
};

/** Public recommendation ID: research date and the row id, e.g. R20261223-42. */
export const recCode = (id: number, researchDate: string) => `R${researchDate.replaceAll("-", "")}-${id}`;
export function parseRecCode(s: string): number | null {
  const m = /^R?(?:\d{8}-)?(\d{1,15})$/.exec(s.trim());
  return m ? Number(m[1]) : null;
}

/** India date (YYYY-MM-DD) of an instant. */
export const istDay = (d: Date | number = new Date()) => new Date((typeof d === "number" ? d : d.getTime()) + 19_800_000).toISOString().slice(0, 10);

export const positionRef = (agent: Agent, id: number) => `${agent === "options" ? "opt" : "eq"}:${id}`;

export const optionInstrument = (u: string, expiry: string, strike: number, right: string) => `OPT:${u}:${expiry}:${strike}:${right}`;

// ------------------------------------------------------------------ derived state

export type RecStatus = "open" | "triggered" | "closed" | "not_triggered" | "expired" | "cancelled" | "failed" | "superseded";
export const STATUS_LABEL: Record<RecStatus, string> = {
  open: "Open idea (not triggered yet)", triggered: "Triggered (position logged)", closed: "Closed", not_triggered: "Not triggered",
  expired: "Expired", cancelled: "Cancelled", failed: "Failed", superseded: "Superseded",
};

export type Derived = {
  status: RecStatus; latestKind: EventKind; latestAt: string; version: number; levels: Levels; conviction: number | null;
  execution: Execution; outcome: Outcome | null; exitPrice: number | null; pnlPct: number | null; corrected: boolean;
};

const EXEC_RANK: Record<Execution, number> = { none: 0, owner_recorded: 1, simulated: 2, verified: 3 };

/**
 * Latest status of a recommendation from its events (sorted by version). The original row is never modified: the
 * latest levels start from the original and follow each event's `newLevels`; a CORRECTION's levels and outcome replace
 * those of the event it corrects in the derived view, while both events stay recorded.
 */
export function derive(rec: Pick<StoredRec, "entry" | "stopLoss" | "targets" | "underlyingStop" | "conviction" | "createdAt">, events: readonly StoredEvent[]): Derived {
  const evs = [...events].sort((a, b) => a.version - b.version);
  let levels: Levels = { entry: rec.entry, stopLoss: rec.stopLoss, targets: rec.targets, underlyingStop: rec.underlyingStop };
  let conviction = rec.conviction;
  let execution: Execution = "none";
  let outcome: Outcome | null = null;
  let exitPrice: number | null = null;
  let status: RecStatus = "open";
  let corrected = false;
  // Realised P&L is measured from the recorded fill, not from later research levels.
  let filledAt: number | null = null;
  // Everything recorded for a retracted (mistakenly logged) position is kept in the history but not derived from.
  const retracted = new Set(evs.filter((e) => e.kind === "POSITION_RETRACTED" && e.positionRef).map((e) => e.positionRef));
  for (const e of evs) {
    if (e.positionRef && retracted.has(e.positionRef)) continue;
    if (e.newLevels) levels = { ...levels, ...e.newLevels };
    if (e.newConviction !== null && e.newConviction !== undefined) conviction = e.newConviction;
    if (EXEC_RANK[e.execution] > EXEC_RANK[execution]) execution = e.execution;
    if (e.kind === "CORRECTION") {
      corrected = true;
      const px = exitOf(e);
      if (px !== null) exitPrice = px;
      // An explicit corrected outcome wins; a corrected exit price alone re-derives profit or loss from the entry.
      if (e.outcome) outcome = e.outcome;
      else if (px !== null && (outcome === "profit" || outcome === "loss" || outcome === "breakeven")) {
        const base = filledAt ?? levels.entry ?? null;
        if (base) outcome = exitOutcome(base, px);
      }
      continue;
    }
    if (e.kind === "POSITION_LOGGED") {
      status = "triggered";
      const f = Array.isArray(e.fills) ? (e.fills as { price?: unknown }[]).find((x) => typeof x?.price === "number" && (x.price as number) > 0) : undefined;
      if (filledAt === null) filledAt = f ? (f.price as number) : (e.newLevels?.entry ?? null);
    }
    if (e.kind === "POSITION_CLOSED") { status = "closed"; exitPrice = exitOf(e); outcome = e.outcome; }
    if (e.kind === "NOT_TRIGGERED") { status = "not_triggered"; outcome = "not_triggered"; }
    if (e.kind === "EXPIRED") { status = "expired"; outcome = "expired"; }
    if (e.kind === "CANCELLED") { status = "cancelled"; outcome = "cancelled"; }
    if (e.kind === "FAILED") { status = "failed"; outcome = "failed"; }
    if (e.kind === "SUPERSEDED" && status === "open") status = "superseded";
  }
  const last = evs.at(-1);
  const entry = filledAt ?? levels.entry ?? null;
  const pnlPct = exitPrice !== null && entry ? Math.round((exitPrice / entry - 1) * 10_000) / 100 : null;
  return { status, latestKind: last?.kind ?? "ORIGINAL", latestAt: last?.at ?? rec.createdAt, version: last?.version ?? 1, levels, conviction, execution, outcome, exitPrice, pnlPct, corrected };
}

function exitOf(e: StoredEvent): number | null {
  const d = e.details as { exitPrice?: unknown } | null;
  return d && typeof d.exitPrice === "number" && Number.isFinite(d.exitPrice) ? d.exitPrice : null;
}

/** Outcome of a recorded exit (long positions: the agent only recommends buying options and stocks). */
export function exitOutcome(entry: number, exit: number): Outcome {
  if (!(entry > 0) || !Number.isFinite(exit)) return "failed";
  const r = exit / entry - 1;
  return Math.abs(r) < 0.0005 ? "breakeven" : r > 0 ? "profit" : "loss";
}

/** Archive mode of a recommendation from its execution evidence: research only, paper (simulated) or live (verified). */
export const modeOf = (d: Pick<Derived, "execution">): Mode | "recorded" =>
  d.execution === "verified" ? "live" : d.execution === "simulated" ? "paper" : d.execution === "owner_recorded" ? "recorded" : "research";

// ------------------------------------------------------------------ follow-up decisions

type AdviceLike = { action: string; stopLoss: number; t1Hit?: boolean } | null | undefined;

const ACTION_KIND: Record<string, EventKind> = { HOLD: "HOLD", TRAIL_SL: "TRAIL_SL", BOOK_PARTIAL: "PARTIAL_EXIT", EXIT: "EXIT" };

/**
 * The follow-up event a new monitor decision produces, or null when nothing changed. Events are recorded when the
 * action changes or the protective stop is revised; an unchanged HOLD every minute is not a new decision.
 */
export function followUp(prev: AdviceLike, next: NonNullable<AdviceLike>, reasons: string[]): NewEvent | null {
  const kind = ACTION_KIND[next.action];
  if (!kind) return null;
  const stopMoved = !!prev && Math.abs(prev.stopLoss - next.stopLoss) > 1e-9;
  const changed = !prev || prev.action !== next.action;
  if (!changed && !stopMoved) return null;
  const k: EventKind = !changed && stopMoved ? "TRAIL_SL" : kind;
  const reason = reasons.length ? reasons.join(" ") : k === "HOLD" ? "Original thesis and levels still valid." : `${EVENT_LABEL[k]} by the monitor rules.`;
  return {
    kind: k, reason,
    prevLevels: prev ? { stopLoss: prev.stopLoss } : null,
    newLevels: stopMoved || !prev ? { stopLoss: next.stopLoss } : null,
  };
}

// ------------------------------------------------------------------ untriggered sweep

/**
 * Whether an untriggered open idea should now be archived as NOT_TRIGGERED or EXPIRED. `sessionsSince` is the number
 * of completed trading sessions after the research date (the caller counts them with the trading calendar).
 */
export function sweepKind(rec: Pick<StoredRec, "agent" | "horizon" | "researchDate">, expiry: string | null, today: string, sessionsSince: number): "NOT_TRIGGERED" | "EXPIRED" | null {
  if (expiry && expiry < today) return "EXPIRED";
  const window = rec.agent === "equity" ? ENTRY_WINDOW.equity : rec.agent === "options" ? (rec.horizon === "intraday" ? ENTRY_WINDOW.intraday : ENTRY_WINDOW.positional)
    : rec.agent === "investment" ? ENTRY_WINDOW.investment : rec.horizon === "intraday" ? ENTRY_WINDOW.intraday : rec.horizon === "positional" ? ENTRY_WINDOW.positionalTrade : ENTRY_WINDOW.equity;
  return sessionsSince >= window ? "NOT_TRIGGERED" : null;
}

// ------------------------------------------------------------------ filters and summaries

export type ArchiveFilter = {
  from: string | null; to: string | null; date: string | null; assetClass: AssetClass | null; instrument: string | null;
  strategy: string | null; horizon: string | null; original: string | null; status: RecStatus | null;
  result: "successful" | "unsuccessful" | null; mode: Mode | "recorded" | null; month: string;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);
const pick = <T extends string>(v: unknown, allowed: readonly T[]): T | null => (allowed.includes(one(v) as T) ? (one(v) as T) : null);
const text = (v: unknown, re: RegExp) => { const s = String(one(v) ?? "").trim().toUpperCase(); return s && re.test(s) ? s : null; };

export const ASSET_CLASSES: readonly AssetClass[] = ["equity", "option", "option_strategy", "future", "commodity", "forex", "crypto"];
export const HORIZONS = ["intraday", "positional", "3m", "12m"] as const;
export const STATUSES = Object.keys(STATUS_LABEL) as RecStatus[];

/** Parses the archive page's search params; anything unrecognised is ignored. */
export function parseFilter(q: Record<string, unknown>, today: string): ArchiveFilter {
  const day = (v: unknown) => (DAY.test(String(one(v) ?? "")) ? String(one(v)) : null);
  const month = /^\d{4}-\d{2}$/.test(String(one(q.month) ?? "")) ? String(one(q.month)) : (day(q.date) ?? today).slice(0, 7);
  return {
    from: day(q.from), to: day(q.to), date: day(q.date), month,
    assetClass: pick(q.asset, ASSET_CLASSES), instrument: text(q.instrument, /^[A-Z0-9 &_.:-]{1,60}$/),
    strategy: (() => { const s = String(one(q.strategy) ?? "").trim(); return /^[A-Za-z0-9 _.-]{1,60}$/.test(s) ? s : null; })(),
    horizon: pick(q.horizon, HORIZONS), original: text(q.original, /^[A-Z_ ]{1,20}$/),
    status: pick(q.status, STATUSES), result: pick(q.result, ["successful", "unsuccessful"] as const),
    mode: pick(q.mode, ["research", "recorded", "paper", "live"] as const),
  };
}

/** Post-filters on derived values (the SQL query applies the stored-column filters). */
export function matchesDerived(f: ArchiveFilter, d: Derived): boolean {
  if (f.status && d.status !== f.status) return false;
  if (f.result === "successful" && d.outcome !== "profit") return false;
  if (f.result === "unsuccessful" && d.outcome !== "loss") return false;
  if (f.mode && modeOf(d) !== f.mode) return false;
  return true;
}

export type RunRow = { researchDate: string; status: "completed" | "failed" | "expired" | "cancelled"; agent: Agent; total: number; errors: number; signals: number; recommendations: number;
  /** Instruments actually analysed (selected minus failed or never reached); older callers fall back to total − errors. */
  analysed?: number };

export type DaySummary = {
  date: string; runs: number; failedRuns: number; analysed: number; errors: number; signals: number; recommendations: number; reaffirmed: number;
  noOpportunity: boolean; triggered: number; closed: number; profit: number; loss: number; notTriggered: number;
};

/**
 * Daily research summary from the day's runs and the recommendations researched that day (with derived state). A day
 * with completed runs and no recommendation is a no-opportunity day; it stays in the archive.
 */
/**
 * `reaffirmed`: per day, how many active setups that day's scans re-affirmed (REAFFIRMED events). They are not new
 * recommendations, but a day with them had opportunities.
 */
export function daySummaries(runs: readonly RunRow[], recs: readonly { researchDate: string; d: Derived }[], reaffirmed: ReadonlyMap<string, number> = new Map()): DaySummary[] {
  const by = new Map<string, DaySummary>();
  const get = (date: string) => {
    let s = by.get(date);
    if (!s) by.set(date, (s = { date, runs: 0, failedRuns: 0, analysed: 0, errors: 0, signals: 0, recommendations: 0, reaffirmed: 0, noOpportunity: false, triggered: 0, closed: 0, profit: 0, loss: 0, notTriggered: 0 }));
    return s;
  };
  for (const r of runs) {
    const s = get(r.researchDate);
    s.runs++;
    if (r.status !== "completed") s.failedRuns++;
    s.analysed += r.analysed ?? Math.max(0, r.total - r.errors);
    s.errors += r.errors;
    s.signals += r.signals;
  }
  for (const r of recs) {
    const s = get(r.researchDate);
    s.recommendations++;
    if (r.d.execution !== "none") s.triggered++;
    if (r.d.status === "closed") s.closed++;
    if (r.d.outcome === "profit") s.profit++;
    if (r.d.outcome === "loss") s.loss++;
    if (r.d.status === "not_triggered" || r.d.status === "expired") s.notTriggered++;
  }
  for (const [d, n] of reaffirmed) if (by.has(d) || n) get(d).reaffirmed += n;
  for (const s of by.values()) s.noOpportunity = s.runs > s.failedRuns && s.recommendations === 0 && s.reaffirmed === 0 && s.signals === 0;
  return [...by.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}

/**
 * Unbiased performance summary over EVERY archived recommendation in scope: untriggered and expired ideas are counted
 * as such (never as trades or losses); win rate uses only recommendations with a recorded exit.
 */
export function performance(ds: readonly Derived[]) {
  const total = ds.length;
  const triggered = ds.filter((d) => d.execution !== "none").length;
  const closed = ds.filter((d) => d.status === "closed");
  const wins = closed.filter((d) => d.outcome === "profit").length;
  const losses = closed.filter((d) => d.outcome === "loss").length;
  const untriggered = ds.filter((d) => d.status === "not_triggered" || d.status === "expired").length;
  const open = ds.filter((d) => d.status === "open" || d.status === "triggered").length;
  const pnl = closed.map((d) => d.pnlPct).filter((x): x is number => x !== null);
  return {
    total, triggered, untriggered, open, closed: closed.length, wins, losses,
    winRate: closed.length ? Math.round((wins / closed.length) * 1000) / 10 : null,
    avgPnlPct: pnl.length ? Math.round((pnl.reduce((a, b) => a + b, 0) / pnl.length) * 100) / 100 : null,
  };
}

/**
 * A scan in which every instrument failed (an expired broker session, an outage) found nothing because it could not
 * look: it is archived as failed, with its error count, never as a completed search with no opportunity.
 */
export const runStatus = (rows: number, errors: number): "completed" | "failed" => (rows > 0 && errors >= rows ? "failed" : "completed");

/** Before any archived record (the archive started with XI.20 in 2026). */
const ARCHIVE_START = "2000-01-01";

/**
 * The one date scope used for recommendations, research runs and re-affirmations alike. A single date or a range
 * wins; an open-ended range is closed here (no lower bound: from the archive's start; no upper bound: today), never
 * filled in from the calendar month; with no dates at all, the calendar month is the scope.
 */
export function archiveScope(f: ArchiveFilter, today: string): { scoped: ArchiveFilter; from: string; to: string } {
  if (f.date) return { scoped: f, from: f.date, to: f.date };
  if (f.from || f.to) {
    const from = f.from ?? ARCHIVE_START, to = f.to ?? today;
    return { scoped: { ...f, from, to }, from, to };
  }
  const from = `${f.month}-01`;
  const to = new Date(Date.UTC(Number(f.month.slice(0, 4)), Number(f.month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return { scoped: { ...f, from, to }, from, to };
}
