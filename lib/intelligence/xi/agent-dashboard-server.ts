import "server-only";
/**
 * XI.25A.09 per-agent dashboard data. Reads the discovery runs and items (migration 020) and the archived discovery
 * records (migrations 017 and 019). Tables that are missing read as empty, with the migration named.
 */
import { db } from "../../db";
import { discoveryReady, runsFor, type RunRow } from "./discovery-store.ts";
import { LANES, type Lane } from "./discovery.ts";
import { AGENT_LANES, AGENT_RECORDS, exactChart, parseInstrument, underlyingChart, watchSummary, type ChartRef, type DashboardAgent, type ItemRow } from "./agent-dashboard.ts";

type Sql = Awaited<ReturnType<typeof db>>;

export type DashRec = {
  id: number; instrument: string; underlying: string; assetClass: string; horizon: string; action: string; researchDate: string; createdAt: string;
  entry: number | null; stopLoss: number | null; targets: number[]; underlyingStop: number | null; exits: unknown; reason: string;
  lastKind: string | null; lastAt: string | null; events: number; closed: boolean; replay: boolean; chart: ChartRef; underlyingChart: string | null;
  /** The recorded evidence: for, against, the entry trigger, what invalidates it, and reward to risk. */
  supporting: string[]; contradicting: string[]; entryTrigger: string | null; invalidation: string[]; rewardRisk: number | null;
};

export type LaneBlock = { lane: Lane; label: string; universe: string; run: RunRow | null; summary: ReturnType<typeof watchSummary>; items: ItemRow[] };

export type AgentDashboard = { missing: string[]; lanes: LaneBlock[]; active: DashRec[]; history: DashRec[] };

/** Contract-master tokens for futures and option ids, so each record opens its own contract's chart. */
async function tokens(sql: Sql, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const id of new Set(ids)) {
    const p = parseInstrument(id);
    if (p.kind !== "option" && p.kind !== "future") continue;
    const rows = p.kind === "option"
      ? await sql<{ token: string }[]>`SELECT token FROM derivative_contracts WHERE exchange = ${p.exchange} AND underlying = ${p.underlying} AND expiry = ${p.expiry}
           AND strike = ${p.strike} AND option_type = ${p.right} AND instrument_type IN ('OPTIDX', 'OPTSTK') LIMIT 1`
      : await sql<{ token: string }[]>`SELECT token FROM derivative_contracts WHERE exchange = ${p.exchange} AND underlying = ${p.underlying} AND expiry = ${p.expiry}
           AND instrument_type IN ('FUTIDX', 'FUTSTK') LIMIT 1`;
    if (rows[0]) out.set(id, String(rows[0].token));
  }
  return out;
}

const strs = (x: unknown): string[] => (Array.isArray(x) ? x.map((v) => (typeof v === "string" ? v : v && typeof v === "object" && "label" in v ? String((v as { label: unknown }).label) : "")).filter(Boolean).slice(0, 12) : []);

type RecRow = {
  id: number; instrument: string; underlying: string; asset_class: string; horizon: string; action: string; research_date: Date; created_at: Date;
  entry: number | null; stop_loss: number | null; targets: number[] | null; underlying_stop: number | null; original: Record<string, unknown> | null; reason: string;
  last_kind: string | null; last_at: Date | null; events: number; closed: boolean;
};

export async function agentDashboard(userId: number, agent: DashboardAgent, now = new Date()): Promise<AgentDashboard> {
  const sql = await db();
  const ready = await discoveryReady(sql);
  if (ready.missing.length) return { missing: ready.missing, lanes: [], active: [], history: [] };
  const want = AGENT_LANES[agent];
  const runs = (await runsFor(sql, userId, 120)).filter((r) => want.includes(r.lane));
  const lanes: LaneBlock[] = [];
  for (const lane of want) {
    const run = runs.find((r) => r.lane === lane) ?? null; // runsFor is newest first
    const items: ItemRow[] = run ? (await sql<{ instrument: string; status: string; reason: string | null; scanned_at: Date | null; rec_id: number | null }[]>`
      SELECT instrument, status, reason, scanned_at, rec_id FROM xi_scan_items WHERE run_id = ${run.id}
      ORDER BY CASE status WHEN 'qualified' THEN 0 WHEN 'watch' THEN 1 WHEN 'withheld' THEN 2 WHEN 'rejected' THEN 3 WHEN 'insufficient' THEN 4 WHEN 'failed' THEN 5 ELSE 6 END, instrument LIMIT 1000`)
      .map((i) => ({ lane, instrument: i.instrument, status: i.status, reason: i.reason, scannedAt: i.scanned_at?.toISOString() ?? null, recId: i.rec_id === null ? null : Number(i.rec_id) })) : [];
    lanes.push({ lane, label: LANES[lane].label, universe: LANES[lane].universe, run, summary: watchSummary(items), items });
  }
  const recs = await sql<RecRow[]>`
    SELECT r.id, r.instrument, r.underlying, r.asset_class, r.horizon, r.action, r.research_date, r.created_at, r.entry, r.stop_loss, r.targets, r.underlying_stop, r.original, r.reason,
           le.kind AS last_kind, le.at AS last_at,
           (SELECT count(*)::int FROM agent_recommendation_events e WHERE e.rec_id = r.id) AS events,
           EXISTS (SELECT 1 FROM agent_recommendation_events e WHERE e.rec_id = r.id AND e.kind IN ('POSITION_CLOSED', 'NOT_TRIGGERED', 'EXPIRED', 'CANCELLED', 'FAILED', 'SUPERSEDED', 'EXIT', 'STOP_HIT')) AS closed
      FROM agent_recommendations r
      LEFT JOIN LATERAL (SELECT kind, at FROM agent_recommendation_events e WHERE e.rec_id = r.id ORDER BY version DESC LIMIT 1) le ON true
     WHERE r.user_id = ${userId} AND r.source = 'xi_discovery' AND r.agent IN ${sql(AGENT_RECORDS[agent])} AND r.research_date >= ${new Date(now.getTime() - 120 * 86_400_000)}
     ORDER BY r.id DESC LIMIT 200`;
  const tok = await tokens(sql, recs.map((r) => r.instrument));
  const map = (r: RecRow): DashRec => ({
    id: Number(r.id), instrument: r.instrument, underlying: r.underlying, assetClass: r.asset_class, horizon: r.horizon, action: r.action,
    researchDate: r.research_date.toISOString().slice(0, 10), createdAt: r.created_at.toISOString(),
    entry: r.entry === null ? null : Number(r.entry), stopLoss: r.stop_loss === null ? null : Number(r.stop_loss), targets: (r.targets ?? []).map(Number),
    underlyingStop: r.underlying_stop === null ? null : Number(r.underlying_stop), exits: r.original?.exits ?? null, reason: r.reason,
    lastKind: r.last_kind, lastAt: r.last_at?.toISOString() ?? null, events: r.events, closed: r.closed, replay: Boolean(r.original?.replay),
    chart: exactChart(r.instrument, r.horizon, tok.get(r.instrument) ?? null), underlyingChart: underlyingChart(r.underlying, r.asset_class, r.horizon),
    supporting: strs(r.original?.supporting), contradicting: strs(r.original?.contradicting),
    entryTrigger: typeof r.original?.entryTrigger === "string" ? r.original.entryTrigger : null, invalidation: strs(r.original?.invalidation),
    rewardRisk: typeof r.original?.rewardRisk === "number" && Number.isFinite(r.original.rewardRisk) ? r.original.rewardRisk : null,
  });
  const all = recs.map(map);
  return { missing: [], lanes, active: all.filter((r) => !r.closed), history: all.filter((r) => r.closed).slice(0, 50) };
}
