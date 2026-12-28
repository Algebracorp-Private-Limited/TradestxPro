import "server-only";
import { isAdmin } from "../admin";
import type { SessionUser } from "../auth";
import { ownerUserId } from "./store";

/**
 * Whether the signed-in account is the configured platform owner (AGENT_OWNER_EMAIL, else the first ADMIN_EMAILS
 * entry). Only that one account: being another administrator is not owner authorisation.
 */
export async function isPlatformOwner(user: SessionUser | null): Promise<boolean> {
  if (!user || !isAdmin(user)) return false;
  const o = await ownerUserId().catch(() => null);
  return Boolean(o && o.id === user.id);
}
