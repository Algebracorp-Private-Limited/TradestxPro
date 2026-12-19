import { OPT_SORTS, runOptionScreener, sanitizeOptFilters, type OptSort } from "@/lib/option-screener";
import { json, userHandler } from "@/lib/api";

export const POST = userHandler(async ({ body }) => {
  const b = (body ?? {}) as { filters?: unknown; sort?: string; dir?: string; limit?: number; offset?: number };
  const sort = OPT_SORTS.includes(b.sort as OptSort) ? (b.sort as OptSort) : "contracts";
  const r = await runOptionScreener(sanitizeOptFilters(b.filters), sort, b.dir === "asc" ? "asc" : "desc", Number(b.limit) || 300, Number(b.offset) || 0);
  return json({ ok: true, ...r });
});
