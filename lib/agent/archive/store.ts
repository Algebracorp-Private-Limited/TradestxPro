/**
 * XI.20 Immutable recommendation archive: database functions (migration 017). Pure functions of a postgres client so
 * they run against a scratch database in tests. Rows are only ever INSERTed; the database refuses UPDATE, DELETE and
 * TRUNCATE (see lib/migrations/017-recommendation-archive.ts). A user only reads and writes their own rows.
 */
import type postgres from "postgres";
import { TradingCalendar } from "../../xchart-sdk/calendar/index.ts";
import {
  ARCHIVE_TABLES, TERMINAL, activeLogged, correctionConflict, derive, istDay, matchesDerived, sweepKind,
  type ArchiveFilter, type Derived, type EventKind, type Levels, type NewEvent, type NewRecommendation, type RunRow, type StoredEvent, type StoredRec,
} from "./model.ts";

type Sql = postgres.Sql;
type Tx = postgres.TransactionSql;
const j = (v: unknown) => (v === undefined || v === null ? null : JSON.parse(JSON.stringify(v)));

/** True when migration 017 is applied (all three archive tables exist). */
export async function archiveReady(sql: Sql): Promise<boolean> {
  const rows = await sql<{ t: string | null }[]>`SELECT to_regclass(x)::text AS t FROM unnest(${ARCHIVE_TABLES as unknown as string[]}::text[]) AS x`;
  return rows.length === ARCHIVE_TABLES.length && rows.every((r) => r.t);
}

// ------------------------------------------------------------------ row mapping

type RecRow = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const ts = (v: unknown) => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v));

export function toRec(r: RecRow): StoredRec {
  return {
    id: Number(r.id), userId: Number(r.user_id), parentId: num(r.parent_id), researchDate: day(r.research_date), createdAt: ts(r.created_at)!,
    agent: r.agent as StoredRec["agent"], source: r.source as StoredRec["source"], dedupeKey: String(r.dedupe_key), assetClass: r.asset_class as StoredRec["assetClass"],
    instrument: String(r.instrument), underlying: String(r.underlying), strategy: String(r.strategy), strategyVersion: String(r.strategy_version),
    horizon: String(r.horizon), action: String(r.action), entry: num(r.entry), stopLoss: num(r.stop_loss),
    targets: Array.isArray(r.targets) ? (r.targets as unknown[]).map(Number) : [], underlyingStop: num(r.underlying_stop), conviction: num(r.conviction),
    reason: String(r.reason), original: r.original, dataSnapshot: r.data_snapshot, indicatorSnapshot: r.indicator_snapshot ?? null, risk: r.risk ?? null,
    chartSnapshot: r.chart_snapshot ?? null, marketDataAt: ts(r.market_data_at), aiProvider: (r.ai_provider as string) ?? null, aiModel: (r.ai_model as string) ?? null,
    mode: r.mode as StoredRec["mode"],
  };
}

export function toEvent(r: RecRow): StoredEvent {
  return {
    id: Number(r.id), recId: Number(r.rec_id), version: Number(r.version), at: ts(r.at)!, eventDate: day(r.event_date), kind: r.kind as EventKind,
    prevLevels: (r.prev_levels as Levels) ?? null, newLevels: (r.new_levels as Levels) ?? null, prevConviction: num(r.prev_conviction), newConviction: num(r.new_conviction),
    reason: String(r.reason), indicatorSnapshot: r.indicator_snapshot ?? null, marketDataAt: ts(r.market_data_at), aiProvider: (r.ai_provider as string) ?? null,
    aiModel: (r.ai_model as string) ?? null, notification: (r.notification_status as StoredEvent["notification"]) ?? null,
    execution: r.execution_status as StoredEvent["execution"], positionRef: (r.position_ref as string) ?? null, fills: r.fills ?? null,
    outcome: (r.outcome as StoredEvent["outcome"]) ?? null, correctsEventId: num(r.corrects_event_id), details: r.details ?? null,
  };
}

// ------------------------------------------------------------------ writes

/** Records one scan run (completed, failed, expired or cancelled). */
export async function recordRun(sql: Sql, userId: number, run: Omit<RunRow, "researchDate"> & { researchDate?: string; scheduled: boolean; analysed?: number; note?: string; summary?: unknown; at?: Date }) {
  const at = run.at ?? new Date();
  await sql`INSERT INTO agent_research_runs (user_id, research_date, at, agent, status, scheduled, total, analysed, errors, signals, recommendations, note, summary)
    VALUES (${userId}, ${run.researchDate ?? istDay(at)}, ${at}, ${run.agent}, ${run.status}, ${run.scheduled}, ${run.total}, ${run.analysed ?? run.total - run.errors},
            ${run.errors}, ${run.signals}, ${run.recommendations}, ${run.note ?? ""}, ${sql.json(j(run.summary ?? {}))})`;
}

async function insertEvent(tx: Tx, userId: number, recId: number, e: NewEvent, at: Date) {
  const [{ v }] = await tx<{ v: number }[]>`SELECT COALESCE(MAX(version), 0) + 1 AS v FROM agent_recommendation_events WHERE rec_id = ${recId}`;
  const [row] = await tx`INSERT INTO agent_recommendation_events (rec_id, user_id, version, at, event_date, kind, prev_levels, new_levels, prev_conviction, new_conviction,
      reason, indicator_snapshot, market_data_at, ai_provider, ai_model, notification_status, execution_status, position_ref, fills, outcome, corrects_event_id, details)
    VALUES (${recId}, ${userId}, ${Number(v)}, ${at}, ${istDay(at)}, ${e.kind}, ${e.prevLevels ? tx.json(j(e.prevLevels)) : null}, ${e.newLevels ? tx.json(j(e.newLevels)) : null},
      ${e.prevConviction ?? null}, ${e.newConviction ?? null}, ${e.reason}, ${e.indicatorSnapshot === undefined || e.indicatorSnapshot === null ? null : tx.json(j(e.indicatorSnapshot))},
      ${e.marketDataAt ?? null}, ${e.aiProvider ?? null}, ${e.aiModel ?? null}, ${e.notification ?? null}, ${e.execution ?? "none"}, ${e.positionRef ?? null},
      ${e.fills === undefined || e.fills === null ? null : tx.json(j(e.fills))}, ${e.outcome ?? null}, ${e.correctsEventId ?? null},
      ${e.details === undefined || e.details === null ? null : tx.json(j(e.details))})
    RETURNING *`;
  return toEvent(row);
}

export const TERMINAL_KINDS = [...TERMINAL];

async function lockRec(tx: Tx, userId: number, recId: number) {
  const [r] = await tx`SELECT * FROM agent_recommendations WHERE id = ${recId} AND user_id = ${userId} FOR UPDATE`;
  return r ? toRec(r) : null;
}

async function eventsOf(q: Sql | Tx, recIds: number[]): Promise<Map<number, StoredEvent[]>> {
  const out = new Map<number, StoredEvent[]>();
  if (!recIds.length) return out;
  const rows = await q`SELECT * FROM agent_recommendation_events WHERE rec_id = ANY(${recIds}::bigint[]) ORDER BY rec_id, version`;
  for (const r of rows) {
    const e = toEvent(r);
    out.set(e.recId, [...(out.get(e.recId) ?? []), e]);
  }
  return out;
}

const isTerminal = (evs: readonly StoredEvent[]) => evs.some((e) => TERMINAL.has(e.kind));

/**
 * Appends a decision to a recommendation's history (next version number). Ordinary decisions are refused once the
 * recommendation is finished; CORRECTION events are always allowed. Returns null when the event was not recorded.
 */
export async function appendEvent(sql: Sql, userId: number, recId: number, e: NewEvent, at = new Date()): Promise<StoredEvent | null> {
  return sql.begin(async (tx) => {
    const rec = await lockRec(tx, userId, recId);
    if (!rec) return null;
    if (e.kind === "ORIGINAL") return null;
    const evs = (await eventsOf(tx, [recId])).get(recId) ?? [];
    if (e.kind !== "CORRECTION" && isTerminal(evs)) return null;
    if (e.kind === "CORRECTION" && e.correctsEventId && !evs.some((x) => x.id === e.correctsEventId)) return null;
    // Rechecked under the row lock, so concurrent writers cannot contradict each other:
    // a traded idea is never swept as untriggered, and one recommendation is claimed by one logged position.
    const logged = activeLogged(evs);
    // A retraction must name a position that is logged here, still active, and not closed (a closed trade happened).
    if (e.kind === "POSITION_RETRACTED" && (!logged.some((x) => x.positionRef === e.positionRef) || evs.some((x) => x.kind === "POSITION_CLOSED" && x.positionRef === e.positionRef))) return null;
    if ((e.kind === "NOT_TRIGGERED" || e.kind === "EXPIRED") && logged.length) return null;
    if (e.kind === "POSITION_LOGGED" && logged.some((x) => x.positionRef !== e.positionRef)) return null;
    if (e.kind === "CORRECTION") {
      const px = (e.details as { exitPrice?: unknown } | null | undefined)?.exitPrice;
      if (correctionConflict(e.outcome, typeof px === "number" ? px : null, { logged: logged.length > 0, closed: evs.some((x) => x.kind === "POSITION_CLOSED") })) return null;
    }
    return insertEvent(tx, userId, recId, e, at);
  }) as Promise<StoredEvent | null>;
}

/**
 * Archives a recommendation, once. The dedupe key identifies the same idea; its part before `#` identifies the slot
 * (agent, underlying, horizon, kind) so a different idea in the same slot supersedes an untriggered earlier one.
 * - same idea still active → no new recommendation; a REAFFIRMED event is added when the conviction changed or a new
 *   research day re-affirms it (multi-day ideas keep their original ID);
 * - otherwise a new recommendation with its ORIGINAL event (version 1), linked to the superseded one as its parent.
 */
export async function recordRecommendation(sql: Sql, userId: number, rec: NewRecommendation, opts: { notification?: StoredEvent["notification"]; at?: Date } = {}): Promise<{ id: number; created: boolean }> {
  const at = opts.at ?? new Date();
  const today = istDay(at);
  const slot = rec.dedupeKey.split("#")[0];
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`${userId}|${slot}`}))`;
    const candidates = (await tx`SELECT * FROM agent_recommendations WHERE user_id = ${userId} AND (dedupe_key = ${rec.dedupeKey} OR dedupe_key LIKE ${slot + "#%"})
        AND NOT EXISTS (SELECT 1 FROM agent_recommendation_events e WHERE e.rec_id = agent_recommendations.id AND e.kind IN ${tx(TERMINAL_KINDS)})
        ORDER BY id DESC LIMIT 20 FOR UPDATE`).map(toRec);
    // Active recommendations only, whatever their age: a long-running equity idea keeps one history.
    // Row locks as appendEvent takes them: events are read, and REAFFIRMED or SUPERSEDED added, without a concurrent
    // writer taking the same version.
    const evs = await eventsOf(tx, candidates.map((c) => c.id));
    const active = candidates.filter((c) => !isTerminal(evs.get(c.id) ?? []));
    const same = active.find((c) => c.dedupeKey === rec.dedupeKey);
    if (same) {
      const list = evs.get(same.id) ?? [];
      const d = derive(same, list);
      const lastDay = list.at(-1)?.eventDate ?? same.researchDate;
      // A later scan of the same setup with revised levels is kept as an event; the original row never changes.
      const incoming: Levels = { entry: rec.entry, stopLoss: rec.stopLoss, targets: rec.targets, underlyingStop: rec.underlyingStop };
      const revised = !sameLevels(d.levels, incoming);
      if (revised || (rec.conviction !== null && rec.conviction !== d.conviction) || lastDay !== today) {
        await insertEvent(tx, userId, same.id, {
          kind: "REAFFIRMED",
          reason: `${lastDay !== today ? `Re-affirmed by the ${today} scan` : "Re-affirmed by a later scan"}${revised ? " with revised levels" : ""}${rec.conviction !== null && rec.conviction !== d.conviction ? `${revised ? " and" : " with"} a different conviction` : ""}.`,
          prevLevels: revised ? d.levels : null, newLevels: revised ? incoming : null,
          prevConviction: d.conviction, newConviction: rec.conviction, marketDataAt: rec.marketDataAt ?? null, aiProvider: rec.aiProvider ?? null, aiModel: rec.aiModel ?? null,
          indicatorSnapshot: rec.indicatorSnapshot ?? null, notification: opts.notification ?? null,
        }, at);
      }
      return { id: same.id, created: false };
    }
    // The same idea is stored once per research day (migration 019 enforces it): one that already finished today is not re-opened.
    const [done] = await tx<{ id: string }[]>`SELECT id FROM agent_recommendations WHERE user_id = ${userId} AND research_date = ${today} AND dedupe_key = ${rec.dedupeKey} LIMIT 1`;
    if (done) return { id: Number(done.id), created: false };
    // An untriggered idea in the same slot is superseded by the new one (a triggered one keeps being monitored).
    const prior = active.find((c) => c.dedupeKey !== rec.dedupeKey && !activeLogged(evs.get(c.id) ?? []).length);
    const [row] = await tx`INSERT INTO agent_recommendations (user_id, parent_id, research_date, created_at, agent, source, dedupe_key, asset_class, instrument, underlying,
        strategy, strategy_version, horizon, action, entry, stop_loss, targets, underlying_stop, conviction, reason, original, data_snapshot, indicator_snapshot,
        risk, chart_snapshot, market_data_at, ai_provider, ai_model, mode)
      VALUES (${userId}, ${prior?.id ?? null}, ${today}, ${at}, ${rec.agent}, ${rec.source}, ${rec.dedupeKey}, ${rec.assetClass}, ${rec.instrument}, ${rec.underlying},
        ${rec.strategy}, ${rec.strategyVersion}, ${rec.horizon}, ${rec.action}, ${rec.entry}, ${rec.stopLoss}, ${tx.json(j(rec.targets))}, ${rec.underlyingStop},
        ${rec.conviction}, ${rec.reason}, ${tx.json(j(rec.original) ?? {})}, ${tx.json(j(rec.dataSnapshot) ?? {})},
        ${rec.indicatorSnapshot ? tx.json(j(rec.indicatorSnapshot)) : null}, ${rec.risk ? tx.json(j(rec.risk)) : null}, ${rec.chartSnapshot ? tx.json(j(rec.chartSnapshot)) : null},
        ${rec.marketDataAt ?? null}, ${rec.aiProvider ?? null}, ${rec.aiModel ?? null}, ${rec.mode ?? "research"})
      RETURNING *`;
    const created = toRec(row);
    await insertEvent(tx, userId, created.id, {
      kind: "ORIGINAL", reason: rec.reason, newLevels: { entry: rec.entry, stopLoss: rec.stopLoss, targets: rec.targets, underlyingStop: rec.underlyingStop },
      newConviction: rec.conviction, indicatorSnapshot: rec.indicatorSnapshot ?? null, marketDataAt: rec.marketDataAt ?? null, aiProvider: rec.aiProvider ?? null,
      aiModel: rec.aiModel ?? null, notification: opts.notification ?? null, positionRef: null,
    }, at);
    if (prior) {
      await insertEvent(tx, userId, prior.id, { kind: "SUPERSEDED", reason: `Superseded by ${created.instrument} (${created.action}), recommendation #${created.id}.`, details: { by: created.id } }, at);
    }
    return { id: created.id, created: true };
  }) as Promise<{ id: number; created: boolean }>;
}

const lvl = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null);
function sameLevels(a: Levels, b: Levels): boolean {
  const ta = (a.targets ?? []).map(lvl), tb = (b.targets ?? []).map(lvl);
  return lvl(a.entry) === lvl(b.entry) && lvl(a.stopLoss) === lvl(b.stopLoss) && lvl(a.underlyingStop) === lvl(b.underlyingStop)
    && ta.length === tb.length && ta.every((x, i) => x === tb[i]);
}

/** The recommendation a logged position or holding belongs to, if any. */
export async function recForPosition(sql: Sql, userId: number, ref: string): Promise<number | null> {
  const [r] = await sql<{ rec_id: string }[]>`SELECT rec_id FROM agent_recommendation_events WHERE user_id = ${userId} AND position_ref = ${ref} ORDER BY id LIMIT 1`;
  return r ? Number(r.rec_id) : null;
}

/**
 * Links a position or holding the owner logged to the archive: to the agent's open recommendation for the same
 * instrument when there is one (researched in the last `days` days), else to a new owner-logged recommendation.
 * Execution is `owner_recorded`: the owner says they traded; no broker fill verifies it.
 */
export async function linkPosition(sql: Sql, userId: number, p: {
  ref: string; instrument: string; owner: NewRecommendation; levels: Levels; qty: number; price: number; at?: Date;
  /** A purchase known only by its date (an earlier entry the owner typed in): no fill time is invented. */
  entryDate?: string;
}, days = 10) {
  const at = p.at ?? new Date();
  const anchor = p.entryDate ?? istDay(at);
  const existing = await recForPosition(sql, userId, p.ref);
  if (existing) return existing;
  const cands = (await sql`SELECT * FROM agent_recommendations WHERE user_id = ${userId} AND instrument = ${p.instrument}
      AND source IN ('scan_signal', 'scan_equity') AND horizon = ${p.owner.horizon} AND research_date >= (${anchor}::date - ${days}::int)
      ${p.entryDate ? sql`AND research_date <= ${p.entryDate}` : sql`AND created_at <= ${at}`} ORDER BY id DESC LIMIT 5`).map(toRec);
  const evs = await eventsOf(sql, cands.map((c) => c.id));
  const open = cands.filter((c) => !isTerminal(evs.get(c.id) ?? []) && !activeLogged(evs.get(c.id) ?? []).length);
  const logged = (recId: number, base: Levels | null, matched: boolean): NewEvent => ({
    kind: "POSITION_LOGGED", reason: `Owner logged ${p.qty} @ ${p.price}${matched ? "" : " (no agent recommendation matched this instrument)"}.`,
    prevLevels: base, newLevels: p.levels, execution: "owner_recorded", positionRef: p.ref,
    fills: [{ side: "BUY", qty: p.qty, price: p.price, ...(p.entryDate ? { date: p.entryDate } : { at: at.toISOString() }), source: "owner_recorded" }],
  });
  // appendEvent refuses a recommendation another position claimed meanwhile, or one swept meanwhile: try the next.
  for (const c of open) if (await appendEvent(sql, userId, c.id, logged(c.id, derive(c, evs.get(c.id) ?? []).levels, true), at)) return c.id;
  const again = await recForPosition(sql, userId, p.ref);
  if (again) return again;
  const recId = (await recordRecommendation(sql, userId, p.owner, { at })).id;
  await appendEvent(sql, userId, recId, logged(recId, null, false), at);
  return recId;
}

// ------------------------------------------------------------------ untriggered sweep

/**
 * Archives untriggered ideas whose entry window has passed as NOT_TRIGGERED, and ideas whose contract expired as
 * EXPIRED. Idempotent; runs from the agent's cron. Returns the number of events recorded.
 */
export async function sweepUntriggered(sql: Sql, userId: number, now = new Date(), cal = new TradingCalendar("NSE"), page = 500): Promise<number> {
  const today = istDay(now);
  let n = 0;
  // Pages through every open candidate (keyset on id): ideas still inside their window never hide later overdue ones.
  for (let after = 0; ;) {
    const recs = (await sql`SELECT r.* FROM agent_recommendations r WHERE r.user_id = ${userId} AND r.research_date < ${today}
        AND r.research_date >= ${today}::date - 120 AND r.id > ${after}
        AND NOT EXISTS (SELECT 1 FROM agent_recommendation_events e WHERE e.rec_id = r.id
          AND e.kind IN ('POSITION_CLOSED', 'NOT_TRIGGERED', 'EXPIRED', 'CANCELLED', 'FAILED', 'SUPERSEDED'))
        -- an idea whose entry the XI monitor saw trigger (research mode) is not untriggered
        AND NOT EXISTS (SELECT 1 FROM agent_recommendation_events e WHERE e.rec_id = r.id AND e.kind = 'ENTRY_TRIGGERED')
        -- a traded idea is never swept; one whose only position was retracted (entered in error) is
        AND NOT EXISTS (SELECT 1 FROM agent_recommendation_events e WHERE e.rec_id = r.id AND e.kind = 'POSITION_LOGGED'
          AND NOT EXISTS (SELECT 1 FROM agent_recommendation_events x WHERE x.rec_id = r.id AND x.kind = 'POSITION_RETRACTED' AND x.position_ref = e.position_ref))
        ORDER BY r.id LIMIT ${page}`).map(toRec);
    if (!recs.length) break;
    after = recs[recs.length - 1].id;
    for (const r of recs) {
      const expiry = /^(?:OPT|STRAT):[^:]+:(\d{4}-\d{2}-\d{2})/.exec(r.instrument)?.[1] ?? null;
      const next = new Date(Date.parse(`${r.researchDate}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      const sessions = next <= yesterday ? cal.tradingDaysBetween(next, yesterday) : 0;
      const kind = sweepKind(r, expiry, today, sessions);
      if (!kind) continue;
      const ev = await appendEvent(sql, userId, r.id, {
        kind, outcome: kind === "EXPIRED" ? "expired" : "not_triggered",
        reason: kind === "EXPIRED" ? `The contract expired on ${expiry} with no position logged.` : `No position was logged within the entry window (research date ${r.researchDate}). Not counted as a trade.`,
      }, now);
      if (ev) n++;
    }
    if (recs.length < page) break;
  }
  return n;
}

// ------------------------------------------------------------------ reads

export type ArchiveEntry = { rec: StoredRec; events: StoredEvent[]; d: Derived };

/** Archive search: stored-column filters in SQL, derived filters (status, result, mode) after deriving. */
export async function listArchive(sql: Sql, userId: number, f: ArchiveFilter, limit = 300): Promise<ArchiveEntry[]> {
  const from = f.date ?? f.from;
  const to = f.date ?? f.to;
  const rows = await sql`SELECT * FROM agent_recommendations WHERE user_id = ${userId}
      ${from ? sql`AND research_date >= ${from}` : sql``} ${to ? sql`AND research_date <= ${to}` : sql``}
      ${f.assetClass ? sql`AND asset_class = ${f.assetClass}` : sql``}
      ${f.instrument ? sql`AND (underlying = ${f.instrument} OR instrument = ${f.instrument} OR instrument ILIKE ${"%:" + f.instrument + ":%"})` : sql``}
      ${f.strategy ? sql`AND strategy = ${f.strategy}` : sql``} ${f.horizon ? sql`AND horizon = ${f.horizon}` : sql``}
      ${f.original ? sql`AND upper(action) = ${f.original}` : sql``}
      ORDER BY research_date DESC, id DESC LIMIT ${Math.min(limit * 3, 2000)}`;
  const recs = rows.map(toRec);
  const evs = await eventsOf(sql, recs.map((r) => r.id));
  return recs.map((rec) => {
    const events = evs.get(rec.id) ?? [];
    return { rec, events, d: derive(rec, events) };
  }).filter((x) => matchesDerived(f, x.d)).slice(0, limit);
}

/** One recommendation with its full chronology, its parent and the recommendations that superseded it. */
export async function chronology(sql: Sql, userId: number, recId: number) {
  const [r] = await sql`SELECT * FROM agent_recommendations WHERE id = ${recId} AND user_id = ${userId}`;
  if (!r) return null;
  const rec = toRec(r);
  const events = (await eventsOf(sql, [recId])).get(recId) ?? [];
  const children = (await sql`SELECT id, research_date, instrument, action FROM agent_recommendations WHERE user_id = ${userId} AND parent_id = ${recId} ORDER BY id`)
    .map((c) => ({ id: Number(c.id), researchDate: day(c.research_date), instrument: String(c.instrument), action: String(c.action) }));
  return { rec, events, d: derive(rec, events), children };
}

/** Scan runs in a date range (for the daily research summary). */
export async function runsBetween(sql: Sql, userId: number, from: string, to: string): Promise<RunRow[]> {
  const rows = await sql`SELECT research_date, status, agent, total, analysed, errors, signals, recommendations FROM agent_research_runs
      WHERE user_id = ${userId} AND research_date BETWEEN ${from} AND ${to} ORDER BY research_date DESC, id DESC LIMIT 5000`;
  return rows.map((r) => ({ researchDate: day(r.research_date), status: r.status as RunRow["status"], agent: r.agent as RunRow["agent"], total: Number(r.total), analysed: Number(r.analysed), errors: Number(r.errors), signals: Number(r.signals), recommendations: Number(r.recommendations) }));
}

/** Days of a month that have archived research (runs or recommendations), for the calendar. */
export async function calendarDays(sql: Sql, userId: number, month: string): Promise<Map<string, { runs: number; recs: number; failed: number; reaffirmed: number }>> {
  const from = `${month}-01`;
  const rows = await sql`SELECT d, SUM(runs)::int AS runs, SUM(recs)::int AS recs, SUM(failed)::int AS failed, SUM(re)::int AS re FROM (
      SELECT research_date AS d, 1 AS runs, 0 AS recs, (status <> 'completed')::int AS failed, 0 AS re FROM agent_research_runs WHERE user_id = ${userId} AND research_date >= ${from}::date AND research_date < (${from}::date + interval '1 month')
      UNION ALL
      SELECT research_date, 0, 1, 0, 0 FROM agent_recommendations WHERE user_id = ${userId} AND research_date >= ${from}::date AND research_date < (${from}::date + interval '1 month')
      UNION ALL
      SELECT event_date, 0, 0, 0, 1 FROM agent_recommendation_events WHERE user_id = ${userId} AND kind = 'REAFFIRMED' AND event_date >= ${from}::date AND event_date < (${from}::date + interval '1 month')
    ) x GROUP BY d`;
  return new Map(rows.map((r) => [day(r.d), { runs: Number(r.runs), recs: Number(r.recs), failed: Number(r.failed), reaffirmed: Number(r.re) }]));
}

/** Per day, the setups re-affirmed by that day's scans (they keep their original research date). */
export async function reaffirmedBetween(sql: Sql, userId: number, from: string, to: string): Promise<Map<string, number>> {
  const rows = await sql`SELECT event_date AS d, COUNT(DISTINCT rec_id)::int AS n FROM agent_recommendation_events
    WHERE user_id = ${userId} AND kind = 'REAFFIRMED' AND event_date >= ${from} AND event_date <= ${to} GROUP BY event_date`;
  return new Map(rows.map((r) => [day(r.d), Number(r.n)]));
}

/** Archived recommendations on one underlying (for XChart's historical overlays), newest first. */
export async function recsForUnderlying(sql: Sql, userId: number, underlying: string, limit = 100): Promise<ArchiveEntry[]> {
  const recs = (await sql`SELECT * FROM agent_recommendations WHERE user_id = ${userId} AND underlying = ${underlying} ORDER BY id DESC LIMIT ${limit}`).map(toRec);
  const evs = await eventsOf(sql, recs.map((r) => r.id));
  return recs.map((rec) => { const events = evs.get(rec.id) ?? []; return { rec, events, d: derive(rec, events) }; });
}
