import { timingSafeEqual } from "node:crypto";

/**
 * Bearer check for scheduler endpoints, constant-time. Vercel Cron sends `Authorization: Bearer
 * $CRON_SECRET` automatically when CRON_SECRET is set; cron-job.org is configured with the same header.
 * Returns "ok", "missing-secret" (CRON_SECRET not configured) or "unauthorized".
 */
export function cronAuth(req: Request, secret = process.env.CRON_SECRET): "ok" | "missing-secret" | "unauthorized" {
  if (!secret) return "missing-secret";
  const a = Buffer.from(req.headers.get("authorization") ?? "");
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b) ? "ok" : "unauthorized";
}
