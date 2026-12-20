import { runIndexDetail } from "@/lib/market/service";
import { fail, json, userHandler } from "@/lib/api";

export const POST = userHandler(async ({ user, body }) => {
  const r = await runIndexDetail(user.id, (body ?? {}) as Record<string, unknown>);
  return r ? json({ ok: true, ...r }) : fail("Unknown NSE index.", 404);
});
