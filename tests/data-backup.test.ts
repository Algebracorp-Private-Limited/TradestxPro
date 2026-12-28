// Daily data-only backups (migration 022). All rows are SYNTHETIC (made-up symbols, prices and recommendations).
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";
import { BACKUP_TABLES, NEVER_BACKED_UP, backupMissingDays, buildBackup, confirmOffsite, pruneConfirmed, readBackup, restoreBackup, serverKeepDays, storeBackup } from "../lib/backup/daily.ts";
import { recordRecommendation } from "../lib/agent/archive/store.ts";
import type { NewRecommendation } from "../lib/agent/archive/model.ts";
import { MIGRATIONS } from "../lib/migrations/index.ts";
import { expectedObjects } from "../lib/migrations/schema-objects.ts";
import { freshDb, makeUser, noDbReason } from "./helpers/test-db.ts";

const run = promisify(execFile);
const D = "2026-12-18";

test("migration 022: one row per session and kind, checksum-shaped, append-only order", () => {
  const m = MIGRATIONS.find((x) => x.id === "022-data-backups")!;
  assert.ok(m);
  assert.ok(MIGRATIONS.findIndex((x) => x.id === "022-data-backups") === MIGRATIONS.findIndex((x) => x.id === "021-fo-history") + 1, "append-only order");
  assert.deepEqual(expectedObjects(m.sql).tables, ["data_backups"]);
  assert.match(m.sql, /PRIMARY KEY \(d, kind\)/);
  assert.match(m.sql, /sha256 ~ '\^\[0-9a-f\]\{64\}\$'/);
});

test("contents: market data and the research archive only, never users, sessions, credentials or broker tokens", () => {
  const names = Object.values(BACKUP_TABLES).flat().map((t) => t.name);
  for (const n of NEVER_BACKED_UP) assert.ok(!names.includes(n), n);
  for (const t of Object.values(BACKUP_TABLES).flat()) assert.match(t.where, /\$1::date/, `${t.name} is selected by session date`);
  assert.deepEqual(BACKUP_TABLES.research.map((t) => t.name).slice(0, 2), ["agent_recommendations", "agent_recommendation_events"], "parents restore before children");
});

const rec = (over: Partial<NewRecommendation> = {}): NewRecommendation => ({
  agent: "equity", source: "xi_discovery", dedupeKey: "equity|SYNA|swing", assetClass: "equity", instrument: "NSE:SYNA", underlying: "SYNA", strategy: "breakout",
  strategyVersion: "t", horizon: "swing", action: "BUY", entry: 100, stopLoss: 95, targets: [108, 112], underlyingStop: null, conviction: null, reason: "Synthetic setup.",
  original: { synthetic: true }, dataSnapshot: { close: 99 }, marketDataAt: `${D}T10:00:00Z`, aiProvider: null, aiModel: null, ...over,
});

async function seed(sql: Awaited<ReturnType<typeof freshDb>>) {
  await sql`INSERT INTO eod_days (exchange, kind, d, status, rows) VALUES ('NSE', 'equity', ${D}, 'ok', 2), ('NSE', 'fo', ${D}, 'ok', 2)`;
  await sql`INSERT INTO candles (series, d, o, h, l, c, v) VALUES ('NSE:SYNA', ${D}, 10, 12, 9, 11.5, 1000), ('NSE:SYNB', ${D}, 20, 21, 19, 20.25, 5), ('NSE:SYNA', '2026-12-17', 9, 10, 8, 10, 900)`;
  await sql`INSERT INTO fo_option_history (d, underlying, inst, expiry, strike, opt, open, high, low, close, settle, prev_close, underlying_px, oi_qty, oi_chg_qty, contracts, turnover, lot)
    VALUES (${D}, 'SYNIDX', 'IDO', '2027-01-27', 1000, 'CE', NULL, NULL, NULL, 4.5, 4.5, 4, 1010, 800, 0, 0, NULL, 50)`;
  await sql`INSERT INTO users (email, name, password_hash) VALUES ('secret-user@example.test', 'x', 'hash-must-not-leak')`;
  const u = await makeUser(sql, "owner@example.test");
  const { id } = await recordRecommendation(sql, u, rec(), { at: new Date(`${D}T09:00:00+05:30`) });
  return { u, id };
}

test("build → read → restore round trip keeps exact types, skips existing rows, verifies the checksum", { skip: noDbReason }, async () => {
  const src = await freshDb("bk_src");
  const dst = await freshDb("bk_dst");
  try {
    const { u } = await seed(src);
    const m = await buildBackup(src, D, "market", new Date("2026-12-18T15:00:00Z"));
    assert.deepEqual(m.manifest.tables, { eod_days: 2, candles: 2, equity_day_stats: 0, screener_snapshot: 0, market_breadth_daily: 0, fo_activity: 0, fo_option_history: 1, fo_future_history: 0 });
    assert.equal(m.sha256, createHash("sha256").update(m.payload).digest("hex"));
    const text = readBackup(m.payload, m.sha256);
    assert.equal(text.rows.get("candles")!.length, 2, "only that session's rows");
    assert.throws(() => readBackup(m.payload, "0".repeat(64)), /checksum/);
    const r = await buildBackup(src, D, "research");
    assert.equal(r.manifest.tables.agent_recommendations, 1);
    assert.equal(r.manifest.tables.agent_recommendation_events, 1);
    const blob = (await import("node:zlib")).gunzipSync(Buffer.concat([m.payload])).toString() + (await import("node:zlib")).gunzipSync(r.payload).toString();
    assert.ok(!blob.includes("hash-must-not-leak") && !blob.includes("secret-user@example.test") && !blob.includes("owner@example.test"), "no user rows or e-mail addresses");

    await dst.unsafe(`INSERT INTO users (id, email, name, password_hash) VALUES (${u}, 'owner@example.test', 'o', 'x')`);
    const first = await restoreBackup(dst, m.payload, m.sha256);
    assert.equal(first.inserted.candles, 2);
    await restoreBackup(dst, r.payload, r.sha256);
    const again = await restoreBackup(dst, m.payload);
    assert.equal(again.inserted.candles, 0, "existing rows are never overwritten");
    const q = (sql: typeof src, t: string, w: string) => sql.unsafe<{ j: string }[]>(`SELECT row_to_json(x)::text AS j FROM (SELECT * FROM ${t} WHERE ${w} ORDER BY 1, 2) x`);
    assert.deepEqual(await q(dst, "candles", `d = '${D}'`), await q(src, "candles", `d = '${D}'`));
    assert.deepEqual(await q(dst, "fo_option_history", "true"), await q(src, "fo_option_history", "true"), "NULL ranges and doubles survive exactly");
    assert.deepEqual(await q(dst, "agent_recommendations", "true"), await q(src, "agent_recommendations", "true"), "JSON, timestamps and ids survive exactly");
    const [{ next }] = await dst<{ next: string }[]>`SELECT nextval('agent_recommendations_id_seq')::text AS next`;
    assert.ok(Number(next) > 1, "serial advanced past restored ids");
  } finally {
    await src.end();
    await dst.end();
  }
});

test("server copy: missing days are built newest first (so a long history backfill never delays the new session) and bounded; a rebuilt day bumps its version; stale research is rebuilt", { skip: noDbReason }, async () => {
  const sql = await freshDb("bk_store");
  try {
    const { u } = await seed(sql);
    await sql`INSERT INTO eod_days (exchange, kind, d, status, rows) VALUES ('NSE', 'equity', '2026-12-17', 'ok', 1)`;
    const a = await backupMissingDays(sql, 1, new Date("2026-12-18T15:00:00Z"));
    assert.deepEqual(a!.built.map((b) => [b.d, b.kind]), [[D, "market"], [D, "research"]]);
    assert.equal(a!.pending, 1);
    const b = await backupMissingDays(sql, 3);
    assert.deepEqual(b!.built.map((x) => x.d), ["2026-12-17", "2026-12-17"]);
    assert.deepEqual((await backupMissingDays(sql, 3))!.built, [], "nothing left to do");
    // A later research event on that date makes the research file stale (only recent days are checked).
    // The archive stamps events with the IST trading date, so "today" is today in IST (not UTC, which lags 5½ hours).
    const recent = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    await sql`INSERT INTO eod_days (exchange, kind, d, status, rows) VALUES ('NSE', 'equity', ${recent}, 'ok', 1) ON CONFLICT DO NOTHING`;
    await backupMissingDays(sql, 3);
    await new Promise((r) => setTimeout(r, 20)); // the archive records millisecond times; the backup's are microseconds
    await recordRecommendation(sql, u, rec({ dedupeKey: "equity|SYNB|swing", instrument: "NSE:SYNB", underlying: "SYNB" }), { at: new Date() });
    const c = await backupMissingDays(sql, 3);
    assert.ok(c!.built.some((x) => x.d === recent && x.kind === "research"), JSON.stringify(c));
    const [v] = await sql<{ version: number }[]>`SELECT version FROM data_backups WHERE d = ${recent} AND kind = 'research'`;
    assert.equal(v.version, 2);
    const again = await storeBackup(sql, await buildBackup(sql, D, "market"));
    assert.equal(again!.version, 2);
  } finally {
    await sql.end();
  }
});

test("download API: owner session or a dedicated BACKUP_TOKEN (never CRON_SECRET), constant-time, 404 otherwise", () => {
  const s = readFileSync("app/api/backup/daily/route.ts", "utf8");
  assert.match(s, /process\.env\.BACKUP_TOKEN/);
  assert.ok(!s.includes("CRON_SECRET"));
  assert.match(s, /timingSafeEqual/);
  assert.match(s, /token\.length < 32/);
  assert.match(s, /o\.id === user\.id/);
  assert.match(s, /fail\("Not found\.", 404\)/);
  assert.match(readFileSync("app/api/cron/eod/route.ts", "utf8"), /backupMissingDays\(await db\(\), 3\)/);
});

test("PC script: downloads new files, verifies checksums, skips what it has, keeps the older copy when a day is rebuilt", async () => {
  const file = (n: number) => gzipSync(Buffer.from(`{"backup":"tradestxpro-data","format":1,"kind":"market","d":"${D}","generatedAt":"x","tables":{},"missingTables":[]}\n{"n":${n}}\n`));
  let payload = file(1), version = 1, served = 0, corrupt = false;
  const token = "t".repeat(40);
  const srv = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(404).end(); return; }
    const sha = createHash("sha256").update(payload).digest("hex");
    if (!req.url!.includes("?")) { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, backups: [{ d: D, kind: "market", version, rows: 1, tables: {}, bytes: payload.length, sha256: sha }] })); return; }
    served++;
    res.writeHead(200, { "x-backup-sha256": sha }).end(corrupt ? Buffer.from("garbage") : payload);
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const dir = mkdtempSync(path.join(tmpdir(), "txp-backup-"));
  const pull = () => run(process.execPath, ["scripts/backup-pull.mjs", "--dir", dir, "--url", url], { env: { ...process.env, TXP_BACKUP_TOKEN: token } });
  try {
    const one = await pull();
    assert.match(one.stdout, /1 downloaded, 0 already up to date/);
    const saved = path.join(dir, "2026", "market", `tradestxpro-market-${D}.ndjson.gz`);
    assert.deepEqual(readFileSync(saved), payload);
    assert.match((await pull()).stdout, /0 downloaded, 1 already up to date/);
    assert.equal(served, 1, "an up-to-date file is not downloaded again");
    payload = file(2); version = 2;
    await pull();
    assert.ok(existsSync(saved.replace(".ndjson.gz", "-v1.ndjson.gz")), "older copy kept");
    assert.deepEqual(readFileSync(saved), payload);
    payload = file(3); version = 3; corrupt = true;
    await assert.rejects(pull(), (e: { stderr: string }) => /CHECKSUM MISMATCH/.test(e.stderr));
    assert.deepEqual(readFileSync(saved), file(2), "a corrupt download never replaces a good file");
    assert.ok(!readdirSync(path.dirname(saved)).some((f) => f.endsWith(".part")), "no partial file left behind");
    await assert.rejects(run(process.execPath, ["scripts/backup-pull.mjs", "--dir", dir, "--url", url], { env: { ...process.env, TXP_BACKUP_TOKEN: "wrong" } }), /not found/);
  } finally {
    srv.close();
  }
});

test("off-site copy: only a confirmed, matching checksum lets the server clear a file, after the keep period; a rebuild resets it", { skip: noDbReason }, async () => {
  const sql = await freshDb("bk_offsite");
  try {
    await seed(sql);
    const m = await buildBackup(sql, D, "market");
    await storeBackup(sql, m);
    const now = new Date("2026-12-20T12:00:00Z");
    assert.equal(await pruneConfirmed(sql, 7, new Date("2027-06-01T00:00:00Z")), 0, "never pruned without confirmation, whatever its age");
    assert.equal(await confirmOffsite(sql, D, "market", "0".repeat(64), now), false, "a wrong checksum is not a confirmation");
    assert.equal(await confirmOffsite(sql, D, "market", "bad", now), false);
    assert.equal(await confirmOffsite(sql, D, "market", m.sha256, now), true);
    assert.equal(await pruneConfirmed(sql, 7, new Date("2026-12-26T12:00:00Z")), 0, "kept for the keep period after confirmation");
    assert.equal(await pruneConfirmed(sql, 7, new Date("2026-12-28T12:00:00Z")), 1);
    const [r] = await sql<{ payload: Buffer | null; pruned: boolean; sha256: string; rows: number }[]>`SELECT payload, pruned_at IS NOT NULL AS pruned, sha256, rows FROM data_backups WHERE d = ${D} AND kind = 'market'`;
    assert.equal(r.payload, null);
    assert.ok(r.pruned);
    assert.equal(r.sha256, m.sha256, "the catalogue row stays");
    await assert.rejects(sql`UPDATE data_backups SET offsite_sha256 = NULL WHERE d = ${D}`, /check/i, "a cleared payload must stay backed by a matching off-site confirmation");
    // A rebuilt day is stored again and must be fetched and confirmed again before it can be cleared.
    const again = await storeBackup(sql, await buildBackup(sql, D, "market"));
    assert.equal(again!.version, 2);
    const [x] = await sql<{ has: boolean; offsite: Date | null }[]>`SELECT payload IS NOT NULL AS has, offsite_at AS offsite FROM data_backups WHERE d = ${D} AND kind = 'market'`;
    assert.ok(x.has);
    assert.equal(x.offsite, null);
    assert.equal(await pruneConfirmed(sql, 1, new Date("2030-01-01T00:00:00Z")), 0);
  } finally {
    await sql.end();
  }
});

test("off-site API and keep period: confirmation is token-only, cleared files answer 410, the list has a plain-text form", () => {
  const s = readFileSync("app/api/backup/daily/route.ts", "utf8");
  const post = s.slice(s.indexOf("export async function POST"));
  assert.match(post, /if \(!tokenOk\(req\)\) return fail\("Not found\.", 404\)/);
  assert.doesNotMatch(post, /getSessionUser|allowed\(/, "a browser session cannot confirm");
  assert.match(s, /410/);
  assert.match(s, /format"\) === "tsv"/);
  assert.equal(serverKeepDays({}), 7);
  assert.equal(serverKeepDays({ BACKUP_SERVER_KEEP_DAYS: "3" }), 3);
  assert.equal(serverKeepDays({ BACKUP_SERVER_KEEP_DAYS: "0" }), 7);
  assert.equal(serverKeepDays({ BACKUP_SERVER_KEEP_DAYS: "x" }), 7);
  assert.match(readFileSync("lib/migrations/022-data-backups.ts", "utf8"), /CHECK \(payload IS NOT NULL OR \(pruned_at IS NOT NULL AND offsite_sha256 IS NOT NULL AND offsite_sha256 = sha256\)\)/);
  assert.doesNotMatch(readFileSync("scripts/backup-pull.mjs", "utf8"), /method: "POST"/, "the PC copy never confirms");
});

test("MilesWeb script: curl only; saves verified files, confirms them, rejects corrupt downloads, keeps older versions", { skip: process.platform === "win32" ? "POSIX sh" : false }, async () => {
  const file = (n: number) => gzipSync(Buffer.from(`{"n":${n}}\n`));
  let payload = file(1), version = 1, corrupt = false;
  const onServer = 1;
  const confirms: string[] = [];
  const token = "s".repeat(48);
  const srv = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(404).end(); return; }
    const sha = createHash("sha256").update(payload).digest("hex");
    const u = new URL(req.url!, "http://x");
    if (req.method === "POST") { confirms.push(`${u.searchParams.get("d")}:${u.searchParams.get("sha256") === sha}`); res.writeHead(u.searchParams.get("sha256") === sha ? 200 : 409).end("{}"); return; }
    if (u.searchParams.get("format") === "tsv") { res.writeHead(200).end(`${D}\tmarket\t${version}\t${sha}\t${payload.length}\t${onServer}\n`); return; }
    res.writeHead(200).end(corrupt ? Buffer.from("garbage") : payload);
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const dir = mkdtempSync(path.join(tmpdir(), "txp-offsite-"));
  const { writeFileSync } = await import("node:fs");
  writeFileSync(path.join(dir, "token"), token + "\n");
  const pull = () => run("sh", ["scripts/backup-pull.sh"], { env: { ...process.env, TXP_BACKUP_DIR: dir, TXP_BACKUP_URL: url } });
  const saved = path.join(dir, "data", "2026", "market", `tradestxpro-market-${D}.ndjson.gz`);
  try {
    assert.match((await pull()).stdout, /confirmed/);
    assert.deepEqual(readFileSync(saved), payload);
    assert.deepEqual(confirms, [`${D}:true`]);
    await pull();
    assert.deepEqual(confirms, [`${D}:true`, `${D}:true`], "an existing file is re-confirmed, not downloaded");
    payload = file(2); version = 2;
    await pull();
    assert.ok(existsSync(saved.replace(".ndjson.gz", "-v1.ndjson.gz")), "older copy kept");
    assert.deepEqual(readFileSync(saved), payload);
    payload = file(3); version = 3; corrupt = true;
    const n = confirms.length;
    assert.match((await pull()).stdout, /CHECKSUM MISMATCH/);
    assert.deepEqual(readFileSync(saved), file(2), "a corrupt download never replaces a good file");
    assert.equal(confirms.length, n, "a corrupt download is never confirmed");
    assert.ok(!readdirSync(path.dirname(saved)).some((f) => f.endsWith(".part")));
    assert.ok(!existsSync(path.join(dir, ".auth")), "the header file with the token is removed");
    writeFileSync(path.join(dir, "token"), "short\n");
    await assert.rejects(pull(), (e: { stdout: string }) => /shorter than 32/.test(e.stdout));
  } finally {
    srv.close();
  }
});
