import { runWatch } from "@/lib/market/service";
import { json, userHandler } from "@/lib/api";

export const POST = userHandler(async ({ user, body }) => json({ ok: true, ...(await runWatch(user.id, (body ?? {}) as Record<string, unknown>)) }));
