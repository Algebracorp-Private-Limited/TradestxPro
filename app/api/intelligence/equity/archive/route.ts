import { db } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { requireFlag } from "@/lib/intelligence/http";
import { gate, present } from "@/lib/intelligence/present";

export const dynamic = "force-dynamic";

/** The user's saved Equity AI analyses (summaries, newest first). */
export const GET = userHandler(async ({ user }) => {
  const off = await requireFlag("RESEARCH");
  if (off) return off;
  const sql = await db();
  const rows = await sql<{ id: string; symbol: string; horizon: string; status: string; note: string; name: string | null; analysed_at: Date; saved_at: Date }[]>`
    SELECT id, symbol, horizon, status, note, output->'setup'->>'name' AS name, analysed_at, saved_at
      FROM research_archive WHERE user_id = ${user.id} ORDER BY saved_at DESC LIMIT 200`;
  return json({ ok: true, items: rows.map((r) => ({ id: Number(r.id), symbol: r.symbol, name: r.name, horizon: r.horizon, status: r.status, note: r.note, analysedAt: r.analysed_at.toISOString(), savedAt: r.saved_at.toISOString() })) });
});

/**
 * Save an analysis to the archive. The content is copied from the user's own stored analysis record
 * (ai_analyses), never taken from the request, so the archive shows exactly what the engine produced.
 */
export const POST = userHandler(async ({ user, body }) => {
  const off = await requireFlag("RESEARCH");
  if (off) return off;
  const b = (body ?? {}) as { analysisId?: unknown; note?: unknown };
  const analysisId = Number(b.analysisId);
  if (!Number.isInteger(analysisId) || analysisId <= 0) return fail("This analysis was not stored, so it can't be archived. Run it again and save.");
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 500) : "";
  const sql = await db();
  const [a] = await sql<{ target: string; input_snapshot: { horizon?: string; provenance?: unknown }; output: { setup?: { status?: string } }; created_at: Date }[]>`
    SELECT target, input_snapshot, output, created_at FROM ai_analyses WHERE id = ${analysisId} AND user_id = ${user.id} AND kind = 'equity'`;
  if (!a) return fail("Analysis not found.", 404);
  const [r] = await sql<{ id: string }[]>`
    INSERT INTO research_archive (user_id, analysis_id, symbol, horizon, status, note, output, provenance, analysed_at)
    VALUES (${user.id}, ${analysisId}, ${a.target.replace(/^NSE:/, "")}, ${a.input_snapshot?.horizon ?? ""}, ${a.output?.setup?.status ?? ""}, ${note},
            ${sql.json(a.output as never)}, ${a.input_snapshot?.provenance ? sql.json(a.input_snapshot.provenance as never) : null}, ${a.created_at})
    ON CONFLICT (user_id, analysis_id) WHERE analysis_id IS NOT NULL DO UPDATE SET note = EXCLUDED.note, saved_at = now()
    RETURNING id`;
  // Echo the gated view so the page can confirm what was saved.
  return json({ ok: true, id: Number(r.id), setup: present(((a.output as { setup?: unknown }).setup ?? {}) as Record<string, unknown>, gate()) });
});
