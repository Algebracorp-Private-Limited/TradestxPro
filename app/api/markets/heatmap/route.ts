import { runHeatmap } from "@/lib/market/service";
import { json, userHandler } from "@/lib/api";

export const POST = userHandler(async ({ user, body }) => json({ ok: true, ...(await runHeatmap(user.id, (body ?? {}) as Record<string, unknown>)) }));
