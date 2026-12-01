import "server-only";
import { isAdmin } from "../admin";
import { fail, userHandler } from "../api";
import type { SessionUser } from "../auth";
import { isEnabled } from "../flags";

/** The agents produce actionable levels, so they follow the same regulatory gate as the rest of the platform. */
export const agentsEnabled = () => isEnabled("ACTIONABLE_RECOMMENDATIONS");
export const AGENTS_OFF = "The agents are switched off: the ACTIONABLE_RECOMMENDATIONS feature flag is disabled.";

/** Signed-in admin endpoint. Everyone else gets a plain 404, so the agent stays invisible to other users. */
export function adminHandler<P = Record<string, string>>(fn: (args: { user: SessionUser; body: unknown; req: Request; params: P }) => Promise<Response>) {
  return userHandler<P>(async (args) => {
    if (!isAdmin(args.user)) return fail("Not found.", 404);
    if (!agentsEnabled()) return fail(AGENTS_OFF, 403);
    try {
      return await fn(args);
    } catch (e) {
      // Broker / validation problems are shown to the (admin) user as-is.
      return fail((e as Error).message || "Something went wrong.", 400);
    }
  });
}

export const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export const numOrNull = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
