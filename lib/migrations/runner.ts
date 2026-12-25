/**
 * XI.25A.01 migration runner, shared by scripts/migrate.ts and the owner's database page.
 *
 * - `migrationPlan` is READ-ONLY: it reads schema_migrations if the table exists and never creates anything.
 * - `applyPending` re-reads the plan and refuses unless its token equals the one the operator reviewed, so a deploy
 *   between review and apply can never apply something that was not reviewed. Each migration runs in its own
 *   transaction with its schema_migrations row; an applied migration whose code changed aborts the run.
 */
import { createHash } from "node:crypto";
import type { Sql } from "postgres";
import { MIGRATIONS, MIGRATIONS_TABLE_SQL, type Migration } from "./index.ts";

export const checksumOf = (sqlText: string) => createHash("sha256").update(sqlText).digest("hex");

export type PlanRow = { id: string; description: string; checksum: string; state: "applied" | "pending" | "checksum-mismatch"; appliedAt: string | null; recordedChecksum: string | null };
export type Plan = { rows: PlanRow[]; trackingTable: boolean; pending: string[]; mismatched: string[]; token: string };

export function planToken(rows: Pick<PlanRow, "id" | "checksum" | "state">[]): string {
  const basis = rows.filter((r) => r.state !== "applied").map((r) => `${r.id}:${r.state}:${r.checksum}`).join("\n");
  return checksumOf(basis).slice(0, 16);
}

export async function migrationPlan(sql: Sql, migrations: Migration[] = MIGRATIONS): Promise<Plan> {
  const [{ t }] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.schema_migrations')::text AS t`;
  const recorded = t ? await sql<{ id: string; checksum: string; applied_at: Date }[]>`SELECT id, checksum, applied_at FROM schema_migrations` : [];
  const byId = new Map(recorded.map((r) => [r.id, r]));
  const rows: PlanRow[] = migrations.map((m) => {
    const c = checksumOf(m.sql), r = byId.get(m.id);
    return { id: m.id, description: m.description, checksum: c, state: !r ? "pending" : r.checksum === c ? "applied" : "checksum-mismatch", appliedAt: r ? r.applied_at.toISOString() : null, recordedChecksum: r?.checksum ?? null };
  });
  return { rows, trackingTable: Boolean(t), pending: rows.filter((r) => r.state === "pending").map((r) => r.id), mismatched: rows.filter((r) => r.state === "checksum-mismatch").map((r) => r.id), token: planToken(rows) };
}

export type ApplyResult = { applied: string[]; plan: Plan };

export async function applyPending(sql: Sql, reviewedToken: string, migrations: Migration[] = MIGRATIONS, onApplied?: (id: string) => void): Promise<ApplyResult> {
  const plan = await migrationPlan(sql, migrations);
  if (plan.mismatched.length) throw new Error(`Refused: applied migration(s) changed in code (${plan.mismatched.join(", ")}). Restore the original or add a new migration.`);
  if (plan.token !== reviewedToken) throw new Error(`Refused: the migration plan changed since it was reviewed (reviewed ${reviewedToken}, now ${plan.token}). Review it again.`);
  if (!plan.pending.length) return { applied: [], plan };
  await sql.unsafe(MIGRATIONS_TABLE_SQL);
  const applied: string[] = [];
  for (const m of migrations) {
    if (!plan.pending.includes(m.id)) continue;
    const c = checksumOf(m.sql);
    await sql.begin(async (tx) => {
      await tx.unsafe(m.sql);
      await tx`INSERT INTO schema_migrations (id, description, checksum) VALUES (${m.id}, ${m.description}, ${c})`;
    });
    applied.push(m.id);
    onApplied?.(m.id);
  }
  return { applied, plan: await migrationPlan(sql, migrations) };
}
