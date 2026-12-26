import { timingSafeEqual } from "node:crypto";
import { db, isDbConfigured } from "@/lib/db";
import { fail, json } from "@/lib/api";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { ownerUserId } from "@/lib/agent/store";
import { confirmOffsite } from "@/lib/backup/daily";

export const dynamic = "force-dynamic";

/** A dedicated download token (BACKUP_TOKEN, separate from the scheduler secret), or the signed-in owner. Everyone else: 404. */
function tokenOk(req: Request): boolean {
  const token = process.env.BACKUP_TOKEN;
  const h = req.headers.get("authorization");
  if (!h || !token || token.length < 32) return false;
  const a = Buffer.from(h), b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function allowed(req: Request): Promise<boolean> {
  if (req.headers.get("authorization")) return tokenOk(req);
  const user = await getSessionUser();
  if (!isAdmin(user)) return false;
  const o = await ownerUserId().catch(() => null);
  return Boolean(o && user && o.id === user.id);
}

/**
 * Daily data-only backups (migration 022).
 * - no parameters: the list of stored backups (date, kind, version, rows per table, bytes, SHA-256);
 *   `format=tsv` gives the same list as plain text, one file per line, for the off-site shell script:
 *   `d kind version sha256 bytes on_server(1|0)`;
 * - `d=YYYY-MM-DD&kind=market|research`: that file (gzip NDJSON) with its SHA-256 in `x-backup-sha256`; 410 when the
 *   server copy was cleared after an off-site copy confirmed it.
 */
export async function GET(req: Request) {
  if (!(await allowed(req))) return fail("Not found.", 404);
  if (!isDbConfigured()) return fail("Database not configured.", 503);
  const sql = await db();
  const [{ t }] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.data_backups')::text AS t`;
  if (!t) return fail("Daily backups are not configured (migration 022).", 503);
  const url = new URL(req.url);
  const d = url.searchParams.get("d");
  if (!d) {
    const rows = await sql<{ d: string; kind: string; version: number; created_at: Date; rows: number; tables: Record<string, number>; bytes: number; sha256: string; on_server: boolean; offsite_at: Date | null }[]>`
      SELECT d::text AS d, kind, version, created_at, rows, tables, bytes, sha256, payload IS NOT NULL AS on_server, offsite_at FROM data_backups ORDER BY d, kind`;
    if (url.searchParams.get("format") === "tsv") {
      const body = rows.map((r) => [r.d, r.kind, r.version, r.sha256, r.bytes, r.on_server ? 1 : 0].join("\t")).join("\n");
      return new Response(body ? body + "\n" : "", { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
    }
    return json({ ok: true, backups: rows.map((r) => ({ ...r, created_at: r.created_at.toISOString(), offsite_at: r.offsite_at?.toISOString() ?? null })) });
  }
  const kind = url.searchParams.get("kind") ?? "market";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || (kind !== "market" && kind !== "research")) return fail("d must be YYYY-MM-DD and kind market or research.");
  const [b] = await sql<{ payload: Buffer | null; sha256: string; version: number }[]>`SELECT payload, sha256, version FROM data_backups WHERE d = ${d} AND kind = ${kind}`;
  if (!b) return fail("No backup for that day.", 404);
  if (!b.payload) return fail("This file is no longer on the server: the off-site copy confirmed it and the server copy was cleared.", 410);
  return new Response(new Uint8Array(b.payload), {
    headers: {
      "content-type": "application/gzip",
      "content-disposition": `attachment; filename="tradestxpro-${kind}-${d}.ndjson.gz"`,
      "x-backup-sha256": b.sha256,
      "x-backup-version": String(b.version),
      "cache-control": "no-store",
    },
  });
}

/**
 * Off-site confirmation: `POST ?d=YYYY-MM-DD&kind=market|research&sha256=<hex>` with the BACKUP_TOKEN, sent by the
 * off-site copy after it saved and verified the file. Token only (not a browser session).
 */
export async function POST(req: Request) {
  if (!tokenOk(req)) return fail("Not found.", 404);
  if (!isDbConfigured()) return fail("Database not configured.", 503);
  const url = new URL(req.url);
  const d = url.searchParams.get("d") ?? "", kind = url.searchParams.get("kind") ?? "", sha = url.searchParams.get("sha256") ?? "";
  if (kind !== "market" && kind !== "research") return fail("kind must be market or research.");
  const ok = await confirmOffsite(await db(), d, kind, sha);
  return ok ? json({ ok: true }) : fail("No backup with that date, kind and checksum (it may have been rebuilt: fetch it again).", 409);
}
