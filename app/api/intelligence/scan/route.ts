import { fail, json, userHandler } from "@/lib/api";
import { audit } from "@/lib/auth";
import { createScan, listScans, ScanError } from "@/lib/intelligence/market-scan/jobs";
import { requireFlag, scanDb } from "@/lib/intelligence/http";
import { CONSTITUENT_FILES, getConstituents } from "@/lib/constituents";

export const dynamic = "force-dynamic";

/** GET: the user's recent scans. POST { config, mode, idempotencyKey }: queue a scan (processed in chunks). */
export const GET = userHandler(async ({ user }) => {
  const off = await requireFlag("RESEARCH");
  if (off) return off;
  const r = await scanDb();
  if (r.error) return r.error;
  return json({ ok: true, scans: await listScans(r.sql, user.id) });
});

export const POST = userHandler(async ({ user, body }) => {
  const off = await requireFlag("RESEARCH");
  if (off) return off;
  const r = await scanDb();
  if (r.error) return r.error;
  const b = (body ?? {}) as { config?: unknown; mode?: unknown; idempotencyKey?: unknown };
  const mode = b.mode === "accelerated" ? "accelerated" : "comprehensive";
  // The scanner reads stored constituent lists; load (or refresh, when older than 3 days) each
  // selected index list from NSE first. A failed download leaves the index reported as unavailable.
  const universes = (b.config as { universes?: unknown } | undefined)?.universes;
  const indexKeys = Array.isArray(universes) ? [...new Set(universes.filter((u): u is string => typeof u === "string" && Object.hasOwn(CONSTITUENT_FILES, u)))].slice(0, 30) : [];
  await Promise.all(indexKeys.map((k) => getConstituents(k).catch(() => [])));
  try {
    const job = await createScan(r.sql, user.id, b.config, mode, typeof b.idempotencyKey === "string" ? b.idempotencyKey : null);
    if (!job.reused) await audit(user.id, "intel.scan.create", { jobId: job.id, mode });
    return json({ ok: true, ...job }, job.reused ? 200 : 201);
  } catch (e) {
    if (e instanceof ScanError) return fail(e.message, e.status);
    throw e;
  }
});
