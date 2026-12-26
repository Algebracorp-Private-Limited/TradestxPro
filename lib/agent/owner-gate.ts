/**
 * Owner-only private research (XI.25A.08). `TXP_OWNER_PRIVATE_RESEARCH=1` unlocks the private agents for exactly one
 * account, the configured owner (AGENT_OWNER_EMAIL, else the first ADMIN_EMAILS entry), without touching the public
 * presentation gate: public pages keep withholding entry, stop, targets and capital-based sizes while
 * ACTIONABLE_RECOMMENDATIONS / PERSONALIZED_RECOMMENDATIONS are off. Crypto levels still need CRYPTO_RECOMMENDATIONS.
 * LIVE_EXECUTION is unaffected (hard-disabled). Free of server-only imports so tests can check the rules.
 */
import { isEnabled } from "../flags.ts";
import { gate, type Gate } from "../intelligence/present.ts";

type Env = Record<string, string | undefined>;

export function ownerPrivateResearch(env: Env = process.env): boolean {
  const v = (env.TXP_OWNER_PRIVATE_RESEARCH ?? "").trim().toLowerCase();
  return v === "1" || v === "true";
}

/** Platform-wide flag on (every admin), or the owner switch on (the owner only, checked per request). */
export type AgentMode = "platform" | "owner" | "off";
export function agentMode(env: Env = process.env): AgentMode {
  if (isEnabled("ACTIONABLE_RECOMMENDATIONS", env)) return "platform";
  return ownerPrivateResearch(env) ? "owner" : "off";
}

/**
 * Who may use the private agents. Non-admins: hidden (404). With the owner switch, any administrator other than the
 * owner is hidden too: general administrator access is not owner authorisation.
 */
export function agentDecision(mode: AgentMode, isAdmin: boolean, isOwner: boolean): "on" | "off" | "hidden" {
  if (!isAdmin) return "hidden";
  if (mode === "platform") return "on";
  if (mode === "off") return "off";
  return isOwner ? "on" : "hidden";
}

/**
 * Presentation gate for the private agents' own output, used only behind the access check above (owner pages, owner
 * APIs, and the schedulers, which act for the owner's account). The public `gate()` is never widened.
 */
export function agentGate(env: Env = process.env): Gate {
  const g = gate(env);
  return agentMode(env) === "owner" ? { actionable: true, personalized: true, research: true } : g;
}

/** Crypto levels need the crypto flag in both modes; sizing follows the agent gate. */
export function agentCryptoGate(env: Env = process.env): { actionable: boolean; personalized: boolean } {
  const g = agentGate(env);
  const crypto = isEnabled("CRYPTO_RECOMMENDATIONS", env);
  return { actionable: g.actionable && crypto, personalized: g.personalized && crypto };
}
