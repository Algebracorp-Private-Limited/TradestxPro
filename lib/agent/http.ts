import "server-only";
import { isAdmin } from "../admin";
import { fail, userHandler } from "../api";
import type { SessionUser } from "../auth";
import { audit } from "../auth";
import { ownerUserId } from "./store";
import { agentDecision, agentMode } from "./owner-gate";

/**
 * The agents produce actionable levels. They run when ACTIONABLE_RECOMMENDATIONS is on (every administrator), or with
 * the owner-only switch TXP_OWNER_PRIVATE_RESEARCH (the owner's account only; public pages stay restricted).
 * Schedulers and the Telegram bot act for the owner's account, so for them either mode counts.
 */
export const agentsEnabled = () => agentMode() !== "off";
export const AGENTS_OFF = "The agents are switched off: neither the owner-only switch (TXP_OWNER_PRIVATE_RESEARCH) nor the ACTIONABLE_RECOMMENDATIONS flag is on.";

/** Per-request access to the private agents: "hidden" → 404, "off" → the switched-off notice. */
/** `log`: audit a refused administrator (on for page and API requests; off for the menu and page titles). */
export async function agentAccess(user: SessionUser | null, log = true): Promise<"on" | "off" | "hidden"> {
  const mode = agentMode();
  const admin = isAdmin(user);
  let owner = false;
  if (admin && mode === "owner") {
    const o = await ownerUserId().catch(() => null);
    owner = Boolean(o && user && o.id === user.id);
    if (!owner && user && log) await audit(user.id, "agent.owner_only.denied", {}).catch(() => {});
  }
  return agentDecision(mode, admin, owner);
}

/** Signed-in admin endpoint. Everyone else gets a plain 404, so the agent stays invisible to other users. */
export function adminHandler<P = Record<string, string>>(fn: (args: { user: SessionUser; body: unknown; req: Request; params: P }) => Promise<Response>) {
  return userHandler<P>(async (args) => {
    const access = await agentAccess(args.user);
    if (access === "hidden") return fail("Not found.", 404);
    if (access === "off") return fail(AGENTS_OFF, 403);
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
