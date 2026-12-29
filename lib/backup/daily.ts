/**
 * Daily data-only backups (migration 022). One file per session and kind, gzip-compressed NDJSON:
 *   line 1  {"backup":"tradestxpro-data","format":1,"kind":…,"d":…,"generatedAt":…,"tables":{name: rows}}
 *   then    {"t": table, "r": row} for every row, tables in restore order, rows in primary-key order.
 * Rows are serialised by PostgreSQL itself (row_to_json) and restored with json_populate_recordset, so dates,
 * timestamps, numbers and JSON keep their exact database types. Only market data and the private research archive
 * are included: never users, sessions, credentials, broker tokens or e-mail addresses.
 * Free of server-only imports so tests can exercise it against a scratch database; the cron and API call it.
 */
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Sql } from "postgres";

export type BackupKind = "market" | "research";
export type BackupTable = { name: string; where: string; order: string };

/** Tables per kind, in restore order (parents before children). `$1` is the session date. */
export const BACKUP_TABLES: Record<BackupKind, BackupTable[]> = {
  market: [
    { name: "eod_days", where: "d = $1::date", order: "exchange, kind" },
    { name: "candles", where: "d = $1::date", order: "series" },
    { name: "equity_day_stats", where: "d = $1::date", order: "symbol, series" },
    { name: "screener_snapshot", where: "d = $1::date", order: "symbol" },
    { name: "market_breadth_daily", where: "d = $1::date", order: "universe" },
    { name: "fo_activity", where: "d = $1::date", order: "underlying, inst" },
    { name: "fo_option_history", where: "d = $1::date", order: "underlying, expiry, strike, opt" },
    { name: "fo_future_history", where: "d = $1::date", order: "underlying, expiry" },
  ],
  research: [
    { name: "agent_recommendations", where: "research_date = $1::date", order: "id" },
    { name: "agent_recommendation_events", where: "event_date = $1::date", order: "id" },
    { name: "agent_research_runs", where: "research_date = $1::date", order: "id" },
    { name: "xi_scan_runs", where: "session_date = $1::date", order: "id" },
    { name: "xi_scan_items", where: "run_id IN (SELECT id FROM xi_scan_runs WHERE session_date = $1::date)", order: "run_id, instrument" },
  ],
};

/** Tables whose rows must never be in a backup (checked by tests). */
export const NEVER_BACKED_UP = ["users", "sessions", "email_otps", "broker_connections", "dev_api_keys", "audit_logs", "watchlists", "notifications"];

export type BackupManifest = { backup: "tradestxpro-data"; format: 1; kind: BackupKind; d: string; generatedAt: string; tables: Record<string, number>; missingTables: string[] };
export type BuiltBackup = { manifest: BackupManifest; payload: Buffer; sha256: string; rows: number };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

async function exists(sql: Sql, name: string): Promise<boolean> {
  const [{ t }] = await sql<{ t: string | null }[]>`SELECT to_regclass(${"public." + name})::text AS t`;
  return Boolean(t);
}

/** Builds one day's backup in memory. */
export async function buildBackup(sql: Sql, d: string, kind: BackupKind, now = new Date()): Promise<BuiltBackup> {
  if (!ISO.test(d)) throw new Error("Backup date must be YYYY-MM-DD.");
  const lines: string[] = [];
  const tables: Record<string, number> = {};
  const missingTables: string[] = [];
  for (const t of BACKUP_TABLES[kind]) {
    if (!(await exists(sql, t.name))) { missingTables.push(t.name); continue; }
    const rows = await sql.unsafe<{ j: string }[]>(`SELECT row_to_json(x)::text AS j FROM (SELECT * FROM ${t.name} WHERE ${t.where} ORDER BY ${t.order}) x`, [d]);
    tables[t.name] = rows.length;
    for (const r of rows) lines.push(`{"t":${JSON.stringify(t.name)},"r":${r.j}}`);
  }
  const manifest: BackupManifest = { backup: "tradestxpro-data", format: 1, kind, d, generatedAt: now.toISOString(), tables, missingTables };
  const payload = gzipSync(Buffer.from([JSON.stringify(manifest), ...lines].join("\n") + "\n", "utf8"), { level: 9 });
  return { manifest, payload, sha256: createHash("sha256").update(payload).digest("hex"), rows: lines.length };
}

/** Reads a backup file: verifies the checksum when given, then returns the manifest and rows by table. */
export function readBackup(payload: Buffer, sha256?: string): { manifest: BackupManifest; rows: Map<string, unknown[]> } {
  if (sha256 && createHash("sha256").update(payload).digest("hex") !== sha256) throw new Error("Backup checksum does not match.");
  const text = gunzipSync(payload).toString("utf8");
  const [head, ...rest] = text.split("\n").filter(Boolean);
  const manifest = JSON.parse(head) as BackupManifest;
  if (manifest.backup !== "tradestxpro-data" || manifest.format !== 1) throw new Error("Not a TradestxPro data backup (format 1).");
  const rows = new Map<string, unknown[]>();
  for (const l of rest) {
    const { t, r } = JSON.parse(l) as { t: string; r: unknown };
    rows.set(t, [...(rows.get(t) ?? []), r]);
  }
  for (const [t, n] of Object.entries(manifest.tables)) if ((rows.get(t)?.length ?? 0) !== n) throw new Error(`Backup ${manifest.d} ${t}: ${rows.get(t)?.length ?? 0} rows, manifest says ${n}.`);
  return { manifest, rows };
}

/**
 * Restores a backup into a database: rows that already exist (any unique key) are kept as they are, so restoring
 * twice or over live data never overwrites anything. Tables missing from the target are reported, not created.
 * Serial ids are advanced past the restored rows.
 */
export async function restoreBackup(sql: Sql, payload: Buffer, sha256?: string): Promise<{ d: string; kind: BackupKind; inserted: Record<string, number>; skippedTables: string[] }> {
  const { manifest, rows } = readBackup(payload, sha256);
  const allowed = new Set(BACKUP_TABLES[manifest.kind].map((t) => t.name));
  const inserted: Record<string, number> = {};
  const skippedTables: string[] = [];
  await sql.begin(async (tx) => {
    for (const t of BACKUP_TABLES[manifest.kind]) {
      const list = rows.get(t.name);
      if (!list?.length || !allowed.has(t.name)) continue;
      if (!(await exists(tx as unknown as Sql, t.name))) { skippedTables.push(t.name); continue; }
      let n = 0;
      for (let i = 0; i < list.length; i += 2000) {
        const r = await tx.unsafe(`INSERT INTO ${t.name} SELECT * FROM json_populate_recordset(NULL::${t.name}, $1::text::json) ON CONFLICT DO NOTHING`, [JSON.stringify(list.slice(i, i + 2000))]);
        n += r.count;
      }
      inserted[t.name] = n;
      const [{ s }] = await tx.unsafe<{ s: string | null }[]>(`SELECT CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'id') THEN pg_get_serial_sequence($1, 'id') END AS s`, [t.name]);
      if (s) await tx.unsafe(`SELECT setval($1, GREATEST((SELECT COALESCE(max(id), 1) FROM ${t.name}), 1))`, [s]);
    }
  });
  return { d: manifest.d, kind: manifest.kind, inserted, skippedTables };
}

/** Stores a built backup on the server (migration 022); rebuilding a day replaces it and bumps its version. */
export async function storeBackup(sql: Sql, b: BuiltBackup): Promise<{ version: number } | null> {
  if (!(await exists(sql, "data_backups"))) return null;
  const [r] = await sql<{ version: number }[]>`
    INSERT INTO data_backups (d, kind, rows, tables, bytes, sha256, payload)
    VALUES (${b.manifest.d}, ${b.manifest.kind}, ${b.rows}, ${sql.json(b.manifest.tables)}, ${b.payload.length}, ${b.sha256}, ${b.payload})
    ON CONFLICT (d, kind) DO UPDATE SET version = data_backups.version + 1, created_at = now(), rows = EXCLUDED.rows,
      tables = EXCLUDED.tables, bytes = EXCLUDED.bytes, sha256 = EXCLUDED.sha256, payload = EXCLUDED.payload,
      offsite_at = NULL, offsite_sha256 = NULL, pruned_at = NULL
    RETURNING version`;
  return { version: r.version };
}

/**
 * Builds the backups the server does not have yet: every session the market-data load recorded (NSE equity or F&O
 * ok), oldest missing first, at most `limit` days per call. A day is rebuilt when it was backed up before its data
 * finished loading (an eod_days row loaded after the backup).
 */
export async function backupMissingDays(sql: Sql, limit = 3, now = new Date()): Promise<{ built: { d: string; kind: BackupKind; bytes: number; rows: number }[]; pending: number; pruned: number } | null> {
  if (!(await exists(sql, "data_backups"))) return null;
  const due = await sql<{ d: string }[]>`
    SELECT e.d::text AS d FROM (SELECT d, max(loaded_at) AS loaded FROM eod_days WHERE exchange = 'NSE' AND status = 'ok' GROUP BY d) e
    LEFT JOIN data_backups b ON b.d = e.d AND b.kind = 'market'
    WHERE b.d IS NULL OR b.created_at < e.loaded
    ORDER BY e.d DESC`;
  const built: { d: string; kind: BackupKind; bytes: number; rows: number }[] = [];
  for (const { d } of due.slice(0, limit)) {
    for (const kind of ["market", "research"] as const) {
      const b = await buildBackup(sql, d, kind, now);
      await storeBackup(sql, b);
      built.push({ d, kind, bytes: b.payload.length, rows: b.rows });
    }
  }
  // Research is written all day (the monitor runs after the evening load): rebuild a recent day's research file when
  // that day has events, recommendations or scan runs newer than its backup.
  if (await exists(sql, "agent_recommendation_events")) {
    const stale = await sql<{ d: string }[]>`
      SELECT b.d::text AS d FROM data_backups b WHERE b.kind = 'research' AND b.d >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 7
        AND (EXISTS (SELECT 1 FROM agent_recommendation_events e WHERE e.event_date = b.d AND e.at > b.created_at)
          OR EXISTS (SELECT 1 FROM agent_recommendations r WHERE r.research_date = b.d AND r.created_at > b.created_at))
      ORDER BY b.d`;
    for (const { d } of stale.slice(0, limit)) {
      if (built.some((x) => x.d === d && x.kind === "research")) continue;
      const b = await buildBackup(sql, d, "research", now);
      await storeBackup(sql, b);
      built.push({ d, kind: "research", bytes: b.payload.length, rows: b.rows });
    }
  }
  const pruned = await pruneConfirmed(sql, serverKeepDays(), now);
  return { built, pending: Math.max(0, due.length - Math.min(limit, due.length)), pruned };
}

/**
 * Records that an off-site copy holds this exact file: only when the checksum matches the current version, so a
 * rebuilt day must be fetched again before it can be pruned. Returns false when nothing matched.
 */
export async function confirmOffsite(sql: Sql, d: string, kind: BackupKind, sha256: string, now = new Date()): Promise<boolean> {
  if (!ISO.test(d) || !/^[0-9a-f]{64}$/.test(sha256)) return false;
  const r = await sql`UPDATE data_backups SET offsite_at = ${now}, offsite_sha256 = ${sha256}
    WHERE d = ${d} AND kind = ${kind} AND sha256 = ${sha256}`;
  return r.count === 1;
}

/** Days a confirmed file stays on the server before its payload is cleared (BACKUP_SERVER_KEEP_DAYS, default 7, min 1). */
export function serverKeepDays(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.BACKUP_SERVER_KEEP_DAYS);
  return Number.isInteger(n) && n >= 1 && n <= 3650 ? n : 7;
}

/**
 * Clears the server payload of files an off-site copy confirmed (same checksum) more than `keepDays` ago. Files never
 * confirmed are kept whatever their age. The catalogue row (date, version, checksum, row counts) stays.
 */
export async function pruneConfirmed(sql: Sql, keepDays: number, now = new Date()): Promise<number> {
  if (!(await exists(sql, "data_backups"))) return 0;
  const cutoff = new Date(now.getTime() - Math.max(1, keepDays) * 86_400_000);
  const r = await sql`UPDATE data_backups SET payload = NULL, pruned_at = ${now}
    WHERE payload IS NOT NULL AND offsite_at IS NOT NULL AND offsite_sha256 = sha256 AND offsite_at < ${cutoff}`;
  return r.count;
}
