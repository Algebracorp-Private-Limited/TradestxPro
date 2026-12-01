import { db } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { requireFlag } from "@/lib/intelligence/http";
import { gate, present } from "@/lib/intelligence/present";

export const dynamic = "force-dynamic";

type P = { id: string };
const idOf = (p: P) => (/^\d{1,15}$/.test(p.id) ? Number(p.id) : null);

/** One saved analysis, shown exactly as stored (actionable levels gated as on the live page). */
export const GET = userHandler<P>(async ({ user, params }) => {
  const off = await requireFlag("RESEARCH");
  if (off) return off;
  const id = idOf(params);
  if (!id) return fail("Bad id.");
  const sql = await db();
  const [r] = await sql<{ id: string; analysis_id: string | null; symbol: string; horizon: string; note: string; output: { setup?: Record<string, unknown>; explanation?: unknown }; provenance: unknown; analysed_at: Date; saved_at: Date }[]>`
    SELECT id, analysis_id, symbol, horizon, note, output, provenance, analysed_at, saved_at FROM research_archive WHERE id = ${id} AND user_id = ${user.id}`;
  if (!r) return fail("Not found.", 404);
  const setup = present({ ...(r.output.setup ?? {}), explanation: r.output.explanation ?? null }, gate());
  return json({ ok: true, item: { id: Number(r.id), analysisId: r.analysis_id ? Number(r.analysis_id) : null, symbol: r.symbol, horizon: r.horizon, note: r.note, analysedAt: r.analysed_at.toISOString(), savedAt: r.saved_at.toISOString() }, setup, provenance: r.provenance });
});

/** Remove from the archive (the underlying analysis record is immutable and is kept). */
export const DELETE = userHandler<P>(async ({ user, params }) => {
  const off = await requireFlag("RESEARCH");
  if (off) return off;
  const id = idOf(params);
  if (!id) return fail("Bad id.");
  const sql = await db();
  const r = await sql`DELETE FROM research_archive WHERE id = ${id} AND user_id = ${user.id}`;
  if (!r.count) return fail("Not found.", 404);
  return json({ ok: true });
});
