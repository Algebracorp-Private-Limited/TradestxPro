import { test } from "node:test";
import assert from "node:assert/strict";
import { MIGRATIONS } from "../lib/migrations/index.ts";
import { compareObjects, expectedObjects, migrationState } from "../lib/migrations/schema-objects.ts";
import { applyPending, migrationPlan, planToken } from "../lib/migrations/runner.ts";
import { auditDatabase, deploymentIdentity } from "../lib/migrations/audit.ts";
import { makeUser, noDbReason, scratchDb } from "./helpers/test-db.ts";

test("expected objects are read from every migration's own SQL", () => {
  for (const m of MIGRATIONS) {
    const o = expectedObjects(m.sql);
    assert.ok(Object.values(o).some((v) => v.length), `${m.id} declares at least one object`);
  }
  const arch = expectedObjects(MIGRATIONS.find((m) => m.id === "017-recommendation-archive")!.sql);
  assert.deepEqual(arch.tables, ["agent_recommendations", "agent_recommendation_events", "agent_research_runs"]);
  assert.equal(arch.triggers.length, 6);
  assert.deepEqual(arch.functions, ["txp_archive_immutable"]);
  const wide = expectedObjects(MIGRATIONS.find((m) => m.id === "019-archive-multi-asset")!.sql);
  assert.deepEqual(wide.constraints.sort(), ["agent_recommendation_events_kind_check", "agent_recommendations_agent_check", "agent_recommendations_source_check", "agent_research_runs_agent_check"]);
  assert.deepEqual(wide.indexes, ["agent_recommendations_once_per_day"]);
  assert.deepEqual(expectedObjects(MIGRATIONS.find((m) => m.id === "020-xi-discovery-jobs")!.sql).tables, ["xi_scan_runs", "xi_scan_items", "xi_job_leases", "xi_worker_heartbeats"]);
  // Text inside a function body is not DDL.
  assert.deepEqual(expectedObjects("CREATE FUNCTION f() RETURNS int AS $$ CREATE TABLE nope (x int) $$ LANGUAGE sql;").tables, []);
  assert.deepEqual(expectedObjects("ALTER TABLE t ADD COLUMN IF NOT EXISTS a INT, ADD COLUMN b INT;").columns, ["t.a", "t.b"]);
});

test("migration states: applied, incomplete, edited, pending and applied outside the tool", () => {
  const live = { tables: new Set(["a"]), indexes: new Set<string>(), constraints: new Set<string>(), triggers: new Set<string>(), functions: new Set<string>(), columns: new Set<string>() };
  const checks = compareObjects({ tables: ["a", "b"], indexes: [], constraints: [], triggers: [], functions: [], columns: [] }, live);
  assert.equal(migrationState({ checksum: "x" }, "x", checks), "applied-incomplete");
  assert.equal(migrationState({ checksum: "x" }, "x", checks.filter((c) => c.present)), "applied");
  assert.equal(migrationState({ checksum: "old" }, "x", checks), "checksum-mismatch");
  assert.equal(migrationState(undefined, "x", checks), "partial-unrecorded");
  assert.equal(migrationState(undefined, "x", checks.filter((c) => !c.present)), "pending");
  // A constraint that exists (with the older definition) does not prove a widening migration ran.
  assert.equal(migrationState(undefined, "x", [{ kind: "constraints", name: "c", present: true }, { kind: "indexes", name: "i", present: false }]), "pending");
});

test("plan token: fixed for the same plan, different when anything to apply changes", () => {
  const rows = [{ id: "001", checksum: "a", state: "applied" as const }, { id: "002", checksum: "b", state: "pending" as const }];
  assert.equal(planToken(rows), planToken(rows.map((r) => ({ ...r }))));
  assert.match(planToken(rows), /^[0-9a-f]{16}$/);
  assert.notEqual(planToken(rows), planToken([rows[0], { ...rows[1], checksum: "c" }]));
  assert.notEqual(planToken(rows), planToken([...rows, { id: "003", checksum: "d", state: "pending" as const }]));
  assert.equal(planToken([{ ...rows[0] }, { ...rows[1], state: "applied" as const }]), planToken([]), "nothing pending");
});

test("deployment identity never exposes credentials and says whether this is production", () => {
  const id = deploymentIdentity({ DATABASE_URL: "postgres://app_user:s3cret@ep-cool-name-123-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require", VERCEL_ENV: "production", VERCEL_GIT_COMMIT_SHA: "45212d99c77079" });
  assert.deepEqual(id, { vercelEnv: "production", production: true, commit: "45212d9", branch: null, dbHostLabel: "ep-cool-name-123", dbName: "neondb", pooled: true, neon: true });
  assert.ok(!JSON.stringify(id).includes("s3cret") && !JSON.stringify(id).includes("app_user"));
  assert.equal(deploymentIdentity({ VERCEL_ENV: "preview" }).production, false);
  assert.equal(deploymentIdentity({}).dbHostLabel, null);
  assert.equal(deploymentIdentity({ DATABASE_URL: "postgres://u:p@127.0.0.1:5432/db" }).dbHostLabel, "127.0.0.1");
});

test("database: read-only plan and audit, reviewed-token apply, 019 widening and once-a-day uniqueness", { skip: noDbReason }, async () => {
  const { sql } = await scratchDb("dbaudit", { migrate: false });
  try {
    const before = await migrationPlan(sql);
    assert.equal(before.trackingTable, false);
    assert.equal(before.pending.length, MIGRATIONS.length);
    const a0 = await auditDatabase(sql);
    assert.equal(a0.summary.pending + a0.summary.problems, MIGRATIONS.length);
    const [{ t }] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.schema_migrations')::text AS t`;
    assert.equal(t, null, "plan and audit write nothing");

    await assert.rejects(applyPending(sql, "0000000000000000"), /plan changed/);
    const r = await applyPending(sql, before.token);
    assert.deepEqual(r.applied, MIGRATIONS.map((m) => m.id));
    assert.equal(r.plan.pending.length, 0);
    const a1 = await auditDatabase(sql);
    assert.equal(a1.summary.applied, MIGRATIONS.length, JSON.stringify(a1.migrations.filter((m) => m.state !== "applied").map((m) => [m.id, m.state, m.missing])));
    assert.equal(a1.summary.missingObjects, 0);
    assert.equal(a1.permissions.createOnPublic, true);

    // 019: the other specialist agents and the autonomous pipeline can archive; duplicates on one day are refused.
    const uid = await makeUser(sql, "owner@example.test");
    const rec = (agent: string, source: string, key: string) => sql`INSERT INTO agent_recommendations (user_id, research_date, agent, source, dedupe_key, asset_class, instrument, underlying, strategy, strategy_version, horizon, action, reason, original, data_snapshot)
      VALUES (${uid}, '2026-12-24', ${agent}, ${source}, ${key}, 'future', 'NSE:NIFTY-FUT', 'NIFTY', 'trend', '1', 'swing', 'BUY', 'test', '{}'::jsonb, '{}'::jsonb) RETURNING id`;
    const [row] = await rec("futures", "xi_discovery", "futures|NIFTY#BUY");
    await assert.rejects(rec("futures", "xi_discovery", "futures|NIFTY#BUY"), /once_per_day|duplicate key/);
    await assert.rejects(rec("unknown", "xi_discovery", "k2"), /agent_check/);
    await assert.rejects(sql`UPDATE agent_recommendations SET reason = 'edited' WHERE id = ${row.id}`, /immutable|refused|not allowed/i, "017 immutability still holds");
    const ev = (kind: string, v: number) => sql`INSERT INTO agent_recommendation_events (rec_id, user_id, version, event_date, kind, reason) VALUES (${row.id}, ${uid}, ${v}, '2026-12-24', ${kind}, 'test')`;
    await ev("TARGET_HIT", 2);
    await ev("REVERSAL_WARNING", 3);
    await assert.rejects(ev("BOGUS", 4), /kind_check/);

    // An applied migration edited in code is refused.
    await sql`UPDATE schema_migrations SET checksum = 'tampered' WHERE id = '001-developer-accounts'`;
    const p = await migrationPlan(sql);
    assert.deepEqual(p.mismatched, ["001-developer-accounts"]);
    await assert.rejects(applyPending(sql, p.token), /changed in code/);
    assert.equal((await auditDatabase(sql)).migrations[0].state, "checksum-mismatch");
  } finally {
    await sql.end();
  }
});
