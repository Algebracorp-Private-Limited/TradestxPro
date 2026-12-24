import "server-only";
/**
 * XI.24 compliance register and administrator monitoring (owner/admin only). The register lives in
 * agent_settings.settings.compliance for the owner; every change is audited (`compliance.*`). Nothing here reads or
 * writes a feature flag or a gate.
 */
import { db } from "../db";
import { audit } from "../auth";
import { entitlementsFor, requestActivation, sanitizeEntry, type Activation, type Entry, type GateId } from "./register";

type State = { entries: Entry[]; activations: Activation[] };

export async function loadRegister(ownerId: number): Promise<State> {
  const sql = await db();
  const [r] = await sql<{ c: Partial<State> | null }[]>`SELECT settings->'compliance' AS c FROM agent_settings WHERE user_id = ${ownerId}`.catch(() => []);
  return { entries: Array.isArray(r?.c?.entries) ? r!.c!.entries! : [], activations: Array.isArray(r?.c?.activations) ? r!.c!.activations! : [] };
}
async function save(ownerId: number, s: State) {
  const sql = await db();
  await sql`INSERT INTO agent_settings (user_id, settings, updated_at) VALUES (${ownerId}, ${sql.json({ compliance: s } as never)}, now())
            ON CONFLICT (user_id) DO UPDATE SET settings = agent_settings.settings || EXCLUDED.settings, updated_at = now()`;
}

export async function recordEntry(ownerId: number, actor: number, input: unknown, now = new Date()): Promise<Entry> {
  const s = await loadRegister(ownerId);
  const e = sanitizeEntry(input, `user:${actor}`, now);
  const prev = s.entries.find((x) => x.id === e.id);
  // Editing an entry clears its verification: the changed record must be verified again.
  s.entries = [...s.entries.filter((x) => x.id !== e.id), e].slice(-500);
  await save(ownerId, s);
  await audit(actor, prev ? "compliance.entry.edited" : "compliance.entry.recorded", { id: e.id, kind: e.kind, reference: e.reference, validUntil: e.validUntil, verificationCleared: Boolean(prev?.verification) });
  return e;
}

/** Independent verification: a separate, re-authenticated action that names the verifier and the evidence checked. */
export async function verifyEntry(ownerId: number, actor: number, id: string, verifier: string, evidence: string, now = new Date()): Promise<Entry> {
  const s = await loadRegister(ownerId);
  const e = s.entries.find((x) => x.id === id);
  if (!e) throw new Error("Unknown register entry.");
  const by = verifier.trim().slice(0, 120), ev = evidence.trim().slice(0, 300);
  if (by.length < 3 || ev.length < 10) throw new Error("Name the verifier and describe the evidence checked (for example the public register URL and date).");
  e.verification = { by, evidence: ev, at: now.toISOString() };
  await save(ownerId, s);
  await audit(actor, "compliance.entry.verified", { id, kind: e.kind, verifier: by, evidence: ev });
  return e;
}

export async function removeEntry(ownerId: number, actor: number, id: string): Promise<void> {
  const s = await loadRegister(ownerId);
  const e = s.entries.find((x) => x.id === id);
  if (!e) throw new Error("Unknown register entry.");
  s.entries = s.entries.filter((x) => x.id !== id);
  await save(ownerId, s);
  await audit(actor, "compliance.entry.removed", { id, kind: e.kind, title: e.title });
}

export async function activationRequest(ownerId: number, actor: number, gate: GateId, reason: string, now = new Date()): Promise<Activation> {
  const s = await loadRegister(ownerId);
  const a = requestActivation(gate, s.entries, `user:${actor}`, reason, now);
  s.activations = [...s.activations, a].slice(-200);
  await save(ownerId, s);
  await audit(actor, "compliance.activation.requested", { gate, status: a.status, prerequisites: a.prerequisites });
  return a;
}

// ---------------------------------------------------------------- administrator monitoring
const SECURITY_ACTIONS = ["login_failed", "login_locked", "otp_failed", "xalgo.control.release_denied", "xi.chat.execution_refused"];
export type Monitor = {
  users: { total: number; verified: number; new30: number; locked: number; byPlan: { plan: string; n: number }[] };
  subscriptions: { id: number; email: string; plan: string; trialEndsAt: string | null; valid: boolean; features: ReturnType<typeof entitlementsFor>["features"] }[];
  usage: { label: string; n: number | null }[];
  ai: { calls30: number; tokens30: number; cost30: number | null; errors30: number; byProvider: { provider: string; calls: number; cost: number | null }[] } | null;
  brokers: { broker: string; connected: number; total: number; errors: number }[];
  security: { at: string; action: string; user: number | null; detail: unknown }[];
  audit: { at: string; action: string; user: number | null }[];
};

async function count(q: Promise<{ n: number }[]>): Promise<number | null> {
  try { return Number((await q)[0]?.n ?? 0); } catch { return null; }
}

export async function adminMonitor(now = new Date()): Promise<Monitor> {
  const sql = await db();
  const [u] = await sql<{ total: number; verified: number; new30: number; locked: number }[]>`SELECT count(*)::int AS total, count(email_verified_at)::int AS verified,
      count(*) FILTER (WHERE created_at > now() - interval '30 days')::int AS new30, count(*) FILTER (WHERE locked_until > now())::int AS locked FROM users`;
  const byPlan = await sql<{ plan: string; n: number }[]>`SELECT plan, count(*)::int AS n FROM users GROUP BY plan ORDER BY n DESC`;
  const subs = await sql<{ id: number; email: string; plan: string; trial_ends_at: Date | null }[]>`SELECT id, email, plan, trial_ends_at FROM users ORDER BY created_at DESC LIMIT 100`;
  const usage = [
    { label: "Watchlists", n: await count(sql`SELECT count(*)::int AS n FROM watchlists`) },
    { label: "Saved screens", n: await count(sql`SELECT count(*)::int AS n FROM saved_screens`) },
    { label: "XScript scripts", n: await count(sql`SELECT count(*)::int AS n FROM scripts`) },
    { label: "Saved charts", n: await count(sql`SELECT count(*)::int AS n FROM saved_charts`) },
    { label: "Chart drawing sets", n: await count(sql`SELECT count(*)::int AS n FROM chart_drawing_sets`) },
    { label: "User strategies", n: await count(sql`SELECT count(*)::int AS n FROM user_strategies`) },
    { label: "Paper accounts", n: await count(sql`SELECT count(*)::int AS n FROM paper_accounts`) },
    { label: "Active sessions", n: await count(sql`SELECT count(*)::int AS n FROM sessions WHERE expires_at > now()`) },
  ];
  let ai: Monitor["ai"] = null;
  try {
    const [a] = await sql<{ calls: number; tokens: number; cost: number | null; errors: number }[]>`SELECT count(*)::int AS calls, COALESCE(sum(input_tokens + output_tokens), 0)::int AS tokens,
        sum(cost_usd)::float AS cost, count(*) FILTER (WHERE outcome <> 'ok')::int AS errors FROM ai_usage WHERE at > now() - interval '30 days'`;
    const bp = await sql<{ provider: string; calls: number; cost: number | null }[]>`SELECT provider, count(*)::int AS calls, sum(cost_usd)::float AS cost FROM ai_usage WHERE at > now() - interval '30 days' GROUP BY provider ORDER BY calls DESC`;
    ai = { calls30: a.calls, tokens30: a.tokens, cost30: a.cost, errors30: a.errors, byProvider: bp };
  } catch { ai = null; }
  const brokers = await sql<{ broker: string; connected: number; total: number; errors: number }[]>`SELECT broker, count(*) FILTER (WHERE status = 'connected')::int AS connected, count(*)::int AS total,
      count(*) FILTER (WHERE last_error IS NOT NULL)::int AS errors FROM broker_connections GROUP BY broker ORDER BY broker`.catch(() => []);
  const security = await sql<{ created_at: Date; action: string; user_id: number | null; detail: unknown }[]>`SELECT created_at, action, user_id, detail FROM audit_logs
      WHERE action = ANY(${SECURITY_ACTIONS}) OR action LIKE '%denied%' OR action LIKE '%refused%' ORDER BY id DESC LIMIT 50`.catch(() => []);
  const recent = await sql<{ created_at: Date; action: string; user_id: number | null }[]>`SELECT created_at, action, user_id FROM audit_logs ORDER BY id DESC LIMIT 100`.catch(() => []);
  return {
    users: { ...u, byPlan },
    subscriptions: subs.map((s) => { const e = entitlementsFor(s.plan, s.trial_ends_at, now); return { id: Number(s.id), email: s.email, plan: e.plan, trialEndsAt: s.trial_ends_at?.toISOString() ?? null, valid: e.valid, features: e.features }; }),
    usage, ai, brokers,
    security: security.map((r) => ({ at: r.created_at.toISOString(), action: r.action, user: r.user_id === null ? null : Number(r.user_id), detail: r.detail })),
    audit: recent.map((r) => ({ at: r.created_at.toISOString(), action: r.action, user: r.user_id === null ? null : Number(r.user_id) })),
  };
}
