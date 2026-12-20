import { listIndices } from "@/lib/chart-data";
import { runIndices } from "@/lib/market/service";
import { json, userHandler } from "@/lib/api";

export const GET = userHandler(async () => json({ ok: true, indices: await listIndices() }));

/** Index intelligence: every NSE index with family, latest values, valuation and session-aligned performance. */
export const POST = userHandler(async () => json({ ok: true, ...(await runIndices()) }));
