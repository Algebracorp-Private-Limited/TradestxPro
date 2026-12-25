// Applies Phase 4 migrations (lib/migrations) to a database chosen explicitly by the operator.
//
//   node --experimental-strip-types scripts/migrate.ts --database-url <url>                 dry run (read-only): the plan and its token
//   node --experimental-strip-types scripts/migrate.ts --database-url <url> --apply <token>   applies exactly the reviewed plan
//
// The URL is never read from the environment, so the production DATABASE_URL cannot be migrated by accident. The dry
// run writes nothing (it no longer creates schema_migrations). --apply needs the token the dry run printed: if the plan
// changed in between, nothing is applied. Applied migrations are recorded with a checksum; an edited one aborts.
import postgres from "postgres";
import { applyPending, migrationPlan } from "../lib/migrations/runner.ts";

const args = process.argv.slice(2);
const at = (f: string) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const url = at("--database-url");
const applyIdx = args.indexOf("--apply");
const token = applyIdx >= 0 ? args[applyIdx + 1] : undefined;
if (!url || (applyIdx >= 0 && (!token || token.startsWith("--")))) {
  console.error("Usage: scripts/migrate.ts --database-url <postgres-url> [--apply <plan-token>]");
  process.exit(2);
}
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
const sql = postgres(url, { max: 1, ssl: local ? false : "require", prepare: false, onnotice: () => {} });

try {
  if (applyIdx < 0) {
    const plan = await migrationPlan(sql);
    for (const r of plan.rows) console.log(`${r.state === "applied" ? "=" : r.state === "pending" ? "+" : "!"} ${r.id} — ${r.description} (${r.state})`);
    console.log(plan.pending.length ? `\nPlan token ${plan.token}: re-run with --apply ${plan.token} to apply ${plan.pending.length} migration(s).` : "\nNothing to apply.");
    if (plan.mismatched.length) { console.error(`Checksum mismatch: ${plan.mismatched.join(", ")}`); process.exitCode = 1; }
  } else {
    const r = await applyPending(sql, token!, undefined, (id) => console.log(`✔ ${id} applied`));
    console.log(r.applied.length ? `${r.applied.length} migration(s) applied.` : "Nothing to apply.");
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
