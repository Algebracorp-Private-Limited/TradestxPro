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

export type CronRoute = "agent" | "monitor" | "discovery" | "intelligence" | "eod" | "instruments";
export type CronDecision =
  | { action: "run" }
  /** Run only if the route's own duplicate guard allows it (instruments: not synced in the last 20 h). */
  | { action: "throttled" }
  | { action: "reject"; status: 401 | 503; message: string };

/**
 * One place for each scheduler route's authentication rule (4.1A.5.3):
 * - agent, monitor, discovery: can spend AI credit, call broker data APIs and send alerts; always need the secret
 *   (503 until it is configured).
 * - intelligence: can spend AI credit; needs the secret, and fails closed in production when it is unset.
 * - eod: needs the secret when one is configured; without one it stays callable (idempotent, DB-locked) so a
 *   first load can run after deploy. Readiness reports the missing secret.
 * - instruments: with the secret it runs; without it, it runs only when the master is stale (throttled).
 * A wrong token is always 401.
 */
export function cronDecision(route: CronRoute, req: Request, secret = process.env.CRON_SECRET, production = process.env.NODE_ENV === "production"): CronDecision {
  const a = cronAuth(req, secret);
  if (a === "ok") return { action: "run" };
  if (route === "instruments") return { action: "throttled" };
  if (a === "unauthorized") return { action: "reject", status: 401, message: "Unauthorized" };
  if (route === "agent" || route === "monitor" || route === "discovery") return { action: "reject", status: 503, message: "Set CRON_SECRET to enable the agent scheduler." };
  if (route === "intelligence" && production) return { action: "reject", status: 503, message: "CRON_SECRET is not configured." };
  return { action: "run" };
}
