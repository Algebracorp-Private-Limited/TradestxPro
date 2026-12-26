import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { db, isDbConfigured } from "@/lib/db";
import { serverKeepDays } from "@/lib/backup/daily";
import { ownerUserId } from "@/lib/agent/store";
import { auditDatabase, deploymentIdentity, type DatabaseAudit } from "@/lib/db-audit";
import { ApplyMigrations, VerifyArchive } from "@/components/admin/database-actions";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return isAdmin(await getSessionUser()) ? { title: "Database and migrations", robots: { index: false, follow: false } } : {};
}

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const STATE: Record<string, [string, string]> = {
  applied: ["Applied", "border-emerald-500/40 bg-emerald-500/10 text-emerald-800"],
  pending: ["Pending", "border-amber-500/40 bg-amber-500/10 text-amber-800"],
  "applied-incomplete": ["Applied, objects missing", "border-rose-500/40 bg-rose-500/10 text-rose-800"],
  "checksum-mismatch": ["Checksum mismatch", "border-rose-500/40 bg-rose-500/10 text-rose-800"],
  "partial-unrecorded": ["Objects exist, not recorded", "border-orange-500/40 bg-orange-500/10 text-orange-800"],
};
const chip = (s: string) => <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium ${STATE[s]?.[1] ?? ""}`}>{STATE[s]?.[0] ?? s}</span>;
type BackupRow = { d: string; kind: string; version: number; created_at: Date; rows: number; bytes: number; on_server: boolean; offsite_at: Date | null };
/** Daily data-only backups (migration 022): the latest sessions and the totals; null when 022 is not applied. */
async function dailyBackups(): Promise<{ recent: BackupRow[]; days: number; bytes: number; serverBytes: number; offsite: number; files: number; lastOffsite: Date | null; first: string | null; last: string | null } | null> {
  const sql = await db();
  const [{ t }] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.data_backups')::text AS t`;
  if (!t) return null;
  const recent = await sql<BackupRow[]>`SELECT d::text AS d, kind, version, created_at, rows, bytes, payload IS NOT NULL AS on_server, offsite_at FROM data_backups ORDER BY d DESC, kind LIMIT 14`;
  const [s] = await sql<{ days: number; bytes: string | null; server_bytes: string | null; offsite: number; files: number; last_offsite: Date | null; first: string | null; last: string | null }[]>`
    SELECT count(DISTINCT d)::int AS days, sum(bytes)::text AS bytes, sum(bytes) FILTER (WHERE payload IS NOT NULL)::text AS server_bytes,
      count(*) FILTER (WHERE offsite_at IS NOT NULL AND offsite_sha256 = sha256)::int AS offsite, count(*)::int AS files, max(offsite_at) AS last_offsite,
      min(d)::text AS first, max(d)::text AS last FROM data_backups`;
  return { recent, days: s.days, bytes: Number(s.bytes ?? 0), serverBytes: Number(s.server_bytes ?? 0), offsite: s.offsite, files: s.files, lastOffsite: s.last_offsite, first: s.first, last: s.last };
}
const mb = (n: number) => n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} kB` : `${(n / 1e6).toFixed(1)} MB`;
const yes = (b: boolean | null, good = true) => b === null ? <span className="text-muted">—</span> : <span className={b === good ? "text-up" : "text-down"}>{b ? "yes" : "no"}</span>;

/** XI.25A.01 database audit: this deployment's own database against every migration. Read-only; the owner can apply. */
export default async function DatabasePage() {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const id = deploymentIdentity();
  let a: DatabaseAudit | null = null, error: string | null = null;
  if (isDbConfigured()) a = await auditDatabase(await db()).catch((e) => { error = String((e as Error).message ?? e).slice(0, 300); return null; });
  const owner = await ownerUserId().catch(() => null);
  const isOwner = Boolean(owner && user && owner.id === user.id);
  const backups = isOwner && isDbConfigured() ? await dailyBackups().catch(() => null) : null;
  const problems = a ? a.migrations.filter((m) => m.state !== "applied" && m.state !== "pending") : [];
  return (
    <div className="space-y-4" data-testid="admin-database">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">Database and migrations</h1>
        <p className="text-muted">What this deployment&apos;s own database contains, compared with every migration in the code. The audit runs in a read-only transaction and shows no credentials. Applying migrations is for the platform owner only, after review.</p>
      </header>

      <section className={`${card} ${id.production ? "border-emerald-500/40" : "border-amber-500/50"}`} data-testid="db-identity">
        <h2 className="text-sm font-semibold">Which database is this?</h2>
        <div className="mt-2 grid gap-2 sm:grid-cols-4">
          <p><span className="block text-[10px] uppercase text-muted">Deployment</span><b className={id.production ? "text-emerald-700" : "text-amber-700"}>{id.vercelEnv ?? "not on Vercel (local)"}</b>{id.commit && <span className="text-muted"> · {id.commit}{id.branch ? ` (${id.branch})` : ""}</span>}</p>
          <p><span className="block text-[10px] uppercase text-muted">Database endpoint</span><b className="break-all font-mono text-sky-700">{id.dbHostLabel ?? "not configured"}</b>{id.neon && <span className="text-muted"> · Neon{id.pooled ? ", pooled" : ""}</span>}</p>
          <p><span className="block text-[10px] uppercase text-muted">Database</span><b className="font-mono text-purple-700">{a?.server.database ?? id.dbName ?? "—"}</b>{a && <span className="text-muted"> · Postgres {a.server.version}</span>}</p>
          <p><span className="block text-[10px] uppercase text-muted">Connectivity</span>{a ? <b className={a.roundTripMs < 1500 ? "text-up" : "text-amber-700"}>{a.roundTripMs} ms round trip</b> : <b className="text-down">{error ? "failed" : "not configured"}</b>}</p>
        </div>
        <p className="mt-2 text-muted">{id.production ? "This is the production deployment. Compare the endpoint with the production branch's endpoint in the Neon console to confirm it is the production database (preview deployments use their own Neon branches)." : "This is NOT the production deployment: open this page on www.tradestxpro.com to audit production."}</p>
        {error && <p className="mt-1 text-down">Audit failed: {error}</p>}
      </section>

      {a && <>
        <section className="grid gap-2 sm:grid-cols-4">
          {[["Applied", a.summary.applied, "text-emerald-700"], ["Pending", a.summary.pending, "text-amber-700"], ["Need attention", a.summary.problems, a.summary.problems ? "text-rose-700" : "text-muted"], ["Missing objects (applied)", a.summary.missingObjects, a.summary.missingObjects ? "text-rose-700" : "text-muted"]].map(([k, v, tone]) =>
            <p key={k as string} className={`${card} py-2`}><span className="block text-[10px] uppercase tracking-wide text-muted">{k}</span><b className={`text-lg ${tone}`}>{v}</b></p>)}
        </section>

        <section className={card} data-testid="db-migrations">
          <h2 className="text-sm font-semibold">Migrations ({a.migrations.length})</h2>
          <p className="text-muted">Tracking table schema_migrations: {a.plan.trackingTable ? "present" : "absent (no migration has been applied with the tool yet)"}. Checksums are SHA-256 of each migration&apos;s SQL.</p>
          <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[640px]">
            <thead className="text-left text-muted"><tr><th className="py-1 pr-2">Migration</th><th className="pr-2">State</th><th className="pr-2">Applied</th><th className="pr-2">Checksum</th><th>Objects</th></tr></thead>
            <tbody>{a.migrations.map((m) => <tr key={m.id} className="border-t border-line align-top">
              <td className="py-1 pr-2"><b className="font-mono">{m.id}</b><span className="block text-muted">{m.description}</span></td>
              <td className="pr-2">{chip(m.state)}</td>
              <td className="pr-2 whitespace-nowrap">{m.appliedAt ? m.appliedAt.slice(0, 16).replace("T", " ") : "—"}</td>
              <td className="pr-2">{m.checksumOk === null ? <span className="text-muted">—</span> : yes(m.checksumOk)}</td>
              <td>{m.checks.length - m.missing.length}/{m.checks.length} present{m.state !== "pending" && m.missing.length > 0 && <span className="block break-all text-down">Missing: {m.missing.map((c) => `${c.kind.slice(0, -1)} ${c.name}`).join(", ")}</span>}</td>
            </tr>)}</tbody>
          </table></div>
        </section>

        <section className={card} data-testid="db-permissions">
          <h2 className="text-sm font-semibold">Permissions of the application&apos;s database role</h2>
          <div className="mt-1 grid gap-1 sm:grid-cols-3">
            <p>Role: <b className="font-mono">{a.server.user}</b></p>
            <p>Superuser: {yes(a.permissions.superuser, false)}</p>
            <p>Read-only replica: {yes(a.server.readOnlyReplica, false)}</p>
            <p>CREATE on the database: {yes(a.permissions.createOnDatabase)}</p>
            <p>CREATE in schema public: {yes(a.permissions.createOnPublic)}</p>
            <p>Tables owned by another role: <b className={a.permissions.tablesNotOwned.length ? "text-down" : "text-up"}>{a.permissions.tablesNotOwned.length}</b></p>
          </div>
          {a.permissions.tablesNotOwned.length > 0 && <p className="mt-1 break-all text-down">Migrations that ALTER these tables will fail: {a.permissions.tablesNotOwned.join(", ")}.</p>}
          <p className="mt-1 text-muted">{a.totals.tables} tables, {a.totals.indexes} indexes, {a.totals.constraints} constraints, {a.totals.triggers} triggers in schema public.</p>
        </section>

        <section className={`${card} border-amber-500/40`} data-testid="db-plan">
          <h2 className="text-sm font-semibold">Migration plan</h2>
          {problems.length > 0 && <p className="mt-1 text-down">Resolve first: {problems.map((m) => `${m.id} (${STATE[m.state]?.[0]})`).join("; ")}. The runner refuses to apply while an applied migration&apos;s checksum differs.</p>}
          {a.plan.pending.length === 0 ? <p className="mt-1 text-up">Nothing to apply: every migration is recorded.</p> : <>
            <p className="mt-1">Plan token <code className="rounded bg-amber-500/10 px-1 font-mono text-amber-800">{a.plan.token}</code>: {a.plan.pending.join(", ")}. The token changes if the plan changes, and the runner applies only the plan with this token.</p>
            {isOwner ? <div className="mt-2"><ApplyMigrations token={a.plan.token} pending={a.plan.pending} /></div>
              : <p className="mt-1 text-muted">Only the platform owner ({owner ? owner.email.replace(/^(.{2}).*(@.*)$/, "$1•••$2") : "not configured"}) can apply. From a terminal instead: <code>npm run db:migrate -- --database-url &lt;url&gt;</code>, then <code>--apply {a.plan.token}</code>.</p>}
          </>}
        </section>
      </>}

      {a && isOwner && <section className={card} data-testid="db-archive">
        <h2 className="text-sm font-semibold">Recommendation archive verification</h2>
        <p className="mt-1 text-muted">Runs the real archive code on this database: insert, read back, same-day dedupe, an appended event, refusal of updates and deletes, the Opportunity Centre&apos;s view of the record and, after migration 019, the other agents and the autonomous source. Every write is inside one transaction that is rolled back, so no recommendation is kept.</p>
        <div className="mt-2"><VerifyArchive /></div>
      </section>}

      {isOwner && <section className={card} data-testid="db-daily-backups">
        <h2 className="text-sm font-semibold">Daily data backups</h2>
        <p className="mt-1 text-muted">After each evening load the server stores a compressed copy of that session&apos;s market data (prices, statistics, breadth, F&amp;O activity and per-contract option and futures history) and of the private research archive (recommendations, their events, research runs, scans). No users, sessions, credentials, broker tokens or e-mail addresses are included. Live data is never pruned; these are extra copies.</p>
        {backups === null ? <p className="mt-2 text-amber-700">Not set up: migration 022 (data backups) is not applied on this database.</p> : <>
          <p className="mt-2"><b>{backups.days}</b> sessions backed up{backups.first ? <> ({backups.first} to {backups.last})</> : null}, {mb(backups.bytes)} in total.</p>
          <p className="mt-1" data-testid="db-backups-offsite">Off-site copy (MilesWeb): <b>{backups.offsite}</b> of {backups.files} files confirmed{backups.lastOffsite ? <>, last on {backups.lastOffsite.toISOString().slice(0, 16).replace("T", " ")} UTC</> : <> (none yet)</>}. Kept on this database: {mb(backups.serverBytes)}; a file is cleared here {serverKeepDays()} days after the off-site copy confirms the same checksum, never before.</p>
          {backups.recent.length > 0 && <div className="mt-2 overflow-x-auto"><table className="w-full text-left">
            <thead className="text-muted"><tr><th className="py-1 pr-3">Session</th><th className="pr-3">Kind</th><th className="pr-3">Rows</th><th className="pr-3">Size</th><th className="pr-3">Version</th><th className="pr-3">Built</th><th>Where</th></tr></thead>
            <tbody>{backups.recent.map((b) => <tr key={b.d + b.kind} className="border-t border-line"><td className="py-1 pr-3">{b.d}</td><td className="pr-3">{b.kind}</td><td className="pr-3">{b.rows.toLocaleString("en-IN")}</td><td className="pr-3">{mb(b.bytes)}</td><td className="pr-3">{b.version}</td><td className="pr-3">{b.created_at.toISOString().slice(0, 16).replace("T", " ")} UTC</td><td>{b.on_server ? (b.offsite_at ? "server + off-site" : "server only") : "off-site only"}</td></tr>)}</tbody>
          </table></div>}
        </>}
        <p className="mt-2"><b>Off-site copy:</b> <code>scripts/backup-pull.sh</code> runs daily from cron on the MilesWeb server (curl only), downloads new files, checks each SHA-256 and confirms them. Steps: docs/operations/DATA_BACKUPS.md.</p>
        <p className="mt-2"><b>Copy to your computer:</b> set <code>BACKUP_TOKEN</code> (at least 32 random characters) in Vercel, then on your computer run <code>node scripts/backup-pull.mjs --dir &lt;folder&gt;</code> with <code>TXP_BACKUP_TOKEN</code> set to the same value. It downloads only new files and checks each one&apos;s SHA-256. Schedule it daily with Windows Task Scheduler or cron. Restore with <code>scripts/backup-restore.ts</code> (it never overwrites existing rows). Details: docs/operations/DATA_BACKUPS.md.</p>
      </section>}

      <section className={card} data-testid="db-backup">
        <h2 className="text-sm font-semibold">Backup and recovery</h2>
        <ol className="mt-1 list-decimal space-y-1 pl-4">
          <li><b>Before applying:</b> in the Neon console, create a branch from the production branch named <code>pre-migration-YYYYMMDD</code>. It is an instant copy-on-write snapshot; it counts towards the Neon branch limit, so delete it once the release is verified.</li>
          <li><b>Point-in-time restore:</b> Neon keeps history for the plan&apos;s retention window; the production branch can be restored to a time before the migration (Neon console → Branches → Restore).</li>
          <li><b>Migrations are forward-only:</b> there is no automatic down-migration. A failed migration rolls back its own transaction; the ones before it stay applied and are listed in the error and the audit log. Fix forward with a new migration, or restore the branch.</li>
          <li><b>Verify:</b> reload this page; every migration should read Applied with all objects present.</li>
        </ol>
      </section>
    </div>
  );
}
