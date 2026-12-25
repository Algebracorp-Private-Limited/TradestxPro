/**
 * XI.25A.02 archive verification. Exercises the real archive code on the deployment's own database inside ONE
 * transaction that is always rolled back: nothing it writes is ever kept, so no fictional recommendation reaches
 * production. Checks: insert, retrieval, once-a-day dedupe, append-only events, refusal of UPDATE and DELETE, the
 * Opportunity Centre's reading of the record, and (after migration 019) the other agents and the autonomous source.
 */
import type { Sql } from "postgres";
import { appendEvent, archiveReady, listArchive, recordRecommendation, recsForUnderlying } from "./store.ts";
import { activeDiscoveryRecs } from "../../intelligence/xi/discovery-store.ts";
import type { NewRecommendation } from "./model.ts";
import { toRow } from "../../intelligence/xi/opportunity-centre.ts";

export type Check = { id: string; label: string; ok: boolean | null; detail: string };
export type Verification = { ran: boolean; ok: boolean; checks: Check[]; rolledBack: boolean; note: string };

class Rollback extends Error {}

/** A transaction client that supports the store's own `begin` (as a savepoint), so the real code runs unchanged. */
const nested = (tx: Sql): Sql => new Proxy(tx, { get: (t, p) => (p === "begin" ? (fn: (x: Sql) => unknown) => (t as unknown as { savepoint: (f: unknown) => unknown }).savepoint(fn) : Reflect.get(t, p)) }) as Sql;

const MARK = "XI25A-VERIFY";
const rec = (over: Partial<NewRecommendation> = {}): NewRecommendation => ({
  agent: "equity", source: "scan_equity", dedupeKey: `verify|${MARK}|swing#LONG`, assetClass: "equity", instrument: `NSE:${MARK}`, underlying: MARK,
  strategy: "verification", strategyVersion: "xi-25a-verify", horizon: "swing", action: "BUY", entry: 100, stopLoss: 95, targets: [110, 120], underlyingStop: null,
  conviction: null, reason: "Archive verification record (rolled back, never kept).", original: { verification: true }, dataSnapshot: { verification: true }, ...over,
});

export async function verifyArchive(sql: Sql, userId: number, now = new Date()): Promise<Verification> {
  if (!(await archiveReady(sql))) return { ran: false, ok: false, checks: [], rolledBack: false, note: "The archive tables (migration 017) do not exist: apply the migration plan first." };
  const [{ i }] = await sql<{ i: string | null }[]>`SELECT to_regclass('public.agent_recommendations_once_per_day')::text AS i`;
  const checks: Check[] = [];
  const add = (id: string, label: string, ok: boolean | null, detail: string) => checks.push({ id, label, ok, detail });
  try {
    await sql.begin(async (raw) => {
      const tx = nested(raw as unknown as Sql);
      const a = await recordRecommendation(tx, userId, rec(), { at: now });
      add("insert", "Insert a recommendation with its ORIGINAL event", a.created, a.created ? `Recommendation #${a.id} created.` : "Not created.");
      const found = (await listArchive(tx, userId, { from: null, to: null, date: null, assetClass: null, instrument: MARK, strategy: null, horizon: null, original: null, status: null, result: null, mode: null, month: now.toISOString().slice(0, 7) }, 10)).find((e) => e.rec.id === a.id);
      add("retrieve", "Read it back with its events", Boolean(found && found.events[0]?.kind === "ORIGINAL"), found ? `${found.events.length} event(s); first ${found.events[0]?.kind}.` : "Not found.");
      const b = await recordRecommendation(tx, userId, rec(), { at: now });
      add("dedupe", "The same idea again is not a second recommendation", !b.created && b.id === a.id, b.created ? `A duplicate #${b.id} was created.` : `Reused #${b.id}.`);
      const ev = await appendEvent(tx, userId, a.id, { kind: "HOLD", reason: "Verification event." }, now);
      add("append", "Append a follow-up event", Boolean(ev && ev.version === 2), ev ? `Event version ${ev.version} (${ev.kind}).` : "Refused.");
      const refused = async (q: (t: Sql) => Promise<unknown>) => { try { await raw.savepoint((t) => q(t as unknown as Sql) as Promise<unknown>); return false; } catch { return true; } };
      add("no-update", "The original row cannot be changed", await refused((t) => t`UPDATE agent_recommendations SET entry = 1 WHERE id = ${a.id}`), "UPDATE is refused by the immutability trigger.");
      add("no-delete", "The original row cannot be deleted", await refused((t) => t`DELETE FROM agent_recommendations WHERE id = ${a.id}`), "DELETE is refused by the immutability trigger.");
      add("no-event-edit", "Events cannot be changed", await refused((t) => t`UPDATE agent_recommendation_events SET reason = 'x' WHERE rec_id = ${a.id}`), "UPDATE of an event is refused.");
      if (found) {
        const after = (await listArchive(tx, userId, { from: null, to: null, date: null, assetClass: null, instrument: MARK, strategy: null, horizon: null, original: null, status: null, result: null, mode: null, month: now.toISOString().slice(0, 7) }, 10)).find((e) => e.rec.id === a.id)!;
        const row = toRow(after, null, null);
        add("centre", "The Opportunity Centre reads the same record", row.id === a.id && row.entry === 100 && row.stop === 95, `Centre row ${row.code}: ${row.asset}, ${row.horizon}, entry ${row.entry}, stop ${row.stop}, current action ${row.currentAction}.`);
        const page = await recsForUnderlying(tx, userId, MARK, 50);
        const pr = page.find((e) => e.rec.id === a.id);
        add("agent-page", "The agent pages read the same record", Boolean(pr && pr.rec.entry === 100), pr ? `Agent page sees #${pr.rec.id} (${pr.rec.action}, status ${pr.d.status}).` : "Not visible to the agent pages.");
      }
      if (i) {
        const f = await recordRecommendation(tx, userId, rec({ agent: "futures", source: "xi_discovery", dedupeKey: `xi|index_future|NFO:${MARK}|swing#LONG`, assetClass: "future", instrument: `NFO:${MARK}` }), { at: now });
        add("multi-asset", "Other agents and the autonomous source can archive (migration 019)", f.created, f.created ? `Futures recommendation #${f.id} from xi_discovery created.` : "Not created.");
        const ev2 = await appendEvent(tx, userId, f.id, { kind: "TARGET_HIT", reason: "Verification event." }, now);
        add("monitor-kinds", "Monitor and lifecycle event kinds are accepted (migration 019)", Boolean(ev2), ev2 ? "TARGET_HIT appended." : "Refused.");
        const mon = await activeDiscoveryRecs(tx, userId, now);
        add("monitor", "Live Monitoring retrieves the active autonomous recommendation", mon.some((r) => Number(r.id) === f.id), mon.some((r) => Number(r.id) === f.id) ? `The monitor's query returns #${f.id}.` : "Not returned by the monitor's query.");
        const dupRefused = await refused((t) => t`INSERT INTO agent_recommendations (user_id, research_date, agent, source, dedupe_key, asset_class, instrument, underlying, strategy, strategy_version, horizon, action, reason, original, data_snapshot)
          SELECT user_id, research_date, agent, source, dedupe_key, asset_class, instrument, underlying, strategy, strategy_version, horizon, action, reason, original, data_snapshot FROM agent_recommendations WHERE id = ${f.id}`);
        add("once-per-day", "The database refuses a same-day duplicate (migration 019)", dupRefused, "A raw duplicate INSERT is refused by the unique index.");
      } else {
        add("multi-asset", "Other agents and the autonomous source can archive (migration 019)", null, "Migration 019 is not applied: only the options and equity agents can archive.");
      }
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) return { ran: true, ok: false, checks: [...checks, { id: "error", label: "Verification error", ok: false, detail: ((e as Error).message || "failed").slice(0, 300) }], rolledBack: true, note: "The transaction was rolled back." };
  }
  const ok = checks.every((c) => c.ok !== false) && checks.some((c) => c.ok);
  return { ran: true, ok, checks, rolledBack: true, note: "Every write above was made inside one transaction and rolled back: nothing was kept." };
}
