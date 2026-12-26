/**
 * Plan-aware access to the XChart Suite workspaces (XA.04), decided on the server before the workspace renders.
 *
 * Only entitlements that already exist in the plan definitions (lib/compliance/register.ts) are applied: the
 * strategy lab (XStrategy) and XScript. Nothing is unlocked that a plan does not already include, and no plan or
 * price changes. Products without an existing entitlement are open on every plan until the owner decides their
 * plan access (owner decision DEC-1).
 */
import { entitlementsFor, type Entitlements, type PlanId } from "../compliance/register.ts";

export type SuiteAccess = { allowed: true; basis: string } | { allowed: false; basis: string; reason: string; plan: PlanId };

const RULES: Record<string, { feature: string; allows(e: Entitlements): boolean; needs: string }> = {
  xstrategy: { feature: "strategy lab", allows: (e) => e.strategyLab, needs: "a plan that includes the strategy lab (Premium or Ultimate, or an active free trial)" },
  xscript: { feature: "XScript", allows: (e) => e.xscript !== "none", needs: "a plan that includes XScript (any plan except Essential)" },
};

export function suiteAccess(productId: string, user: { plan: string; trialEndsAt: Date | null }, now: Date = new Date()): SuiteAccess {
  const rule = RULES[productId];
  if (!rule) return { allowed: true, basis: "Open on every plan while plan access is being decided" };
  const ent = entitlementsFor(user.plan, user.trialEndsAt, now);
  if (rule.allows(ent.features)) return { allowed: true, basis: `Included in your plan (${rule.feature})` };
  return { allowed: false, plan: ent.plan, basis: `Needs the ${rule.feature}`, reason: `${ent.valid ? "Your plan does not include" : "Your free trial has ended, so your plan no longer includes"} the ${rule.feature}. It needs ${rule.needs}.` };
}

export const ACCESS_RULE_PRODUCTS = Object.keys(RULES);

/** Reasons the Analysis Engines in XChart PRO are locked for this user, by product id (XA.05). Same rules as above. */
export function engineLocks(user: { plan: string; trialEndsAt: Date | null }, now: Date = new Date()): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of ACCESS_RULE_PRODUCTS) {
    const a = suiteAccess(id, user, now);
    if (!a.allowed) out[id] = a.reason;
  }
  return out;
}
