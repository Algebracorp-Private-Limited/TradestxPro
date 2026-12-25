/**
 * XI.25A.01 database audit: what the running deployment's own database contains, compared with every migration.
 * The server entry point is lib/db-audit.ts; the client is a parameter so this can be tested on a scratch database.
 * Everything runs in one READ ONLY transaction: the audit can never change the database. No credential is read out:
 * the host is reduced to its endpoint label, and user and password are never returned.
 */
import type { Sql } from "postgres";
import { MIGRATIONS } from "./index.ts";
import { migrationPlan, type Plan } from "./runner.ts";
import { compareObjects, expectedObjects, migrationState, type LiveSchema, type MigrationAuditState, type ObjectCheck } from "./schema-objects.ts";

export type DeploymentIdentity = {
  vercelEnv: string | null; production: boolean; commit: string | null; branch: string | null;
  dbHostLabel: string | null; dbName: string | null; pooled: boolean | null; neon: boolean | null;
};

/** Where this deployment runs and which database it points at, without any secret. */
export function deploymentIdentity(env: Record<string, string | undefined> = process.env): DeploymentIdentity {
  let host: string | null = null, name: string | null = null;
  try { const u = new URL(env.DATABASE_URL ?? ""); host = u.hostname || null; name = u.pathname.replace(/^\//, "") || null; } catch { /* not configured */ }
  const label = host ? (/^[\d.]+$|^\[|^localhost$/.test(host) ? host : host.split(".")[0]) : null;
  return {
    vercelEnv: env.VERCEL_ENV ?? null, production: env.VERCEL_ENV === "production",
    commit: env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null, branch: env.VERCEL_GIT_COMMIT_REF ?? null,
    dbHostLabel: label ? label.replace(/-pooler$/, "") : null, dbName: name,
    pooled: host ? /-pooler/.test(host) : null, neon: host ? /neon\.tech$/.test(host) : null,
  };
}

export type MigrationAudit = { id: string; description: string; state: MigrationAuditState; appliedAt: string | null; checksumOk: boolean | null; checks: ObjectCheck[]; missing: ObjectCheck[] };
export type DatabaseAudit = {
  at: string; identity: DeploymentIdentity; roundTripMs: number;
  server: { version: string; database: string; user: string; readOnlyReplica: boolean };
  permissions: { superuser: boolean; createDb: boolean; createRole: boolean; createOnDatabase: boolean; createOnPublic: boolean; tablesNotOwned: string[] };
  plan: Plan; migrations: MigrationAudit[];
  totals: { tables: number; indexes: number; constraints: number; triggers: number };
  summary: { applied: number; pending: number; problems: number; missingObjects: number };
};

export async function auditDatabase(sql: Sql, now = new Date()): Promise<DatabaseAudit> {
  const t0 = Date.now();
  await sql`SELECT 1`;
  const roundTripMs = Date.now() - t0;
  return sql.begin("read only", async (tx) => {
    const t = tx as unknown as Sql;
    const [srv] = await t<{ version: string; database: string; usr: string; replica: boolean }[]>`
      SELECT current_setting('server_version') AS version, current_database() AS database, current_user AS usr, pg_is_in_recovery() AS replica`;
    const [perm] = await t<{ superuser: boolean; createdb: boolean; createrole: boolean; db_create: boolean; schema_create: boolean }[]>`
      SELECT r.rolsuper AS superuser, r.rolcreatedb AS createdb, r.rolcreaterole AS createrole,
             has_database_privilege(current_database(), 'CREATE') AS db_create, has_schema_privilege('public', 'CREATE') AS schema_create
        FROM pg_roles r WHERE r.rolname = current_user`;
    const notOwned = await t<{ name: string }[]>`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tableowner <> current_user ORDER BY 1`;
    const names = async (q: Promise<{ n: string }[]>) => new Set((await q).map((r) => r.n.toLowerCase()));
    const live: LiveSchema = {
      tables: await names(t<{ n: string }[]>`SELECT tablename AS n FROM pg_tables WHERE schemaname = 'public'`),
      indexes: await names(t<{ n: string }[]>`SELECT indexname AS n FROM pg_indexes WHERE schemaname = 'public'`),
      constraints: await names(t<{ n: string }[]>`SELECT c.conname AS n FROM pg_constraint c JOIN pg_namespace s ON s.oid = c.connamespace WHERE s.nspname = 'public'`),
      triggers: await names(t<{ n: string }[]>`SELECT g.tgname AS n FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = 'public' AND NOT g.tgisinternal`),
      functions: await names(t<{ n: string }[]>`SELECT p.proname AS n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname = 'public'`),
      columns: await names(t<{ n: string }[]>`SELECT table_name || '.' || column_name AS n FROM information_schema.columns WHERE table_schema = 'public'`),
    };
    const plan = await migrationPlan(t);
    const migrations: MigrationAudit[] = MIGRATIONS.map((m) => {
      const row = plan.rows.find((r) => r.id === m.id)!;
      const checks = compareObjects(expectedObjects(m.sql), live);
      const state = migrationState(row.recordedChecksum ? { checksum: row.recordedChecksum } : undefined, row.checksum, checks);
      return { id: m.id, description: m.description, state, appliedAt: row.appliedAt, checksumOk: row.recordedChecksum ? row.recordedChecksum === row.checksum : null, checks, missing: checks.filter((c) => !c.present) };
    });
    const applied = migrations.filter((m) => m.state === "applied").length;
    const pending = migrations.filter((m) => m.state === "pending").length;
    return {
      at: now.toISOString(), identity: deploymentIdentity(), roundTripMs,
      server: { version: srv.version, database: srv.database, user: srv.usr, readOnlyReplica: srv.replica },
      permissions: { superuser: perm?.superuser ?? false, createDb: perm?.createdb ?? false, createRole: perm?.createrole ?? false, createOnDatabase: perm?.db_create ?? false, createOnPublic: perm?.schema_create ?? false, tablesNotOwned: notOwned.map((r) => r.name) },
      plan, migrations,
      totals: { tables: live.tables.size, indexes: live.indexes.size, constraints: live.constraints.size, triggers: live.triggers.size },
      summary: { applied, pending, problems: migrations.length - applied - pending, missingObjects: migrations.filter((m) => m.state !== "pending").reduce((a, m) => a + m.missing.length, 0) },
    };
  }) as Promise<DatabaseAudit>;
}
