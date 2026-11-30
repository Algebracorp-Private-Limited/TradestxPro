import "server-only";
import { isAdmin } from "../admin";
import { fail, userHandler } from "../api";
import type { SessionUser } from "../auth";

/** Signed-in admin endpoint. Everyone else gets a plain 404, so the agent stays invisible to other users. */
export function adminHandler<P = Record<string, string>>(fn: (args: { user: SessionUser; body: unknown; req: Request; params: P }) => Promise<Response>) {
  return userHandler<P>(async (args) => {
    if (!isAdmin(args.user)) return fail("Not found.", 404);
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
