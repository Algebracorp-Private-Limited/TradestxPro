import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { runScan } from "@/lib/agent/service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Scan the watchlist now (also sends the Telegram digest when `send` is true). */
export const POST = adminHandler(async ({ user, body }) => {
  const send = Boolean((body as { send?: boolean } | null)?.send);
  return json({ ok: true, ...(await runScan(user.id, { scheduled: false, send })) });
});
