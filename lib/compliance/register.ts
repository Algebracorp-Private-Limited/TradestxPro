/**
 * XI.24 Regulatory and compliance control panel (pure). The register records certifications, registrations,
 * approvals and documents. Nothing in the register changes what the platform does: feature gates are fixed in code
 * (`effectiveGate` takes no register input), and activating a regulated function needs an independently verified
 * register, an audited activation workflow AND a separate code/deployment change. NISM certification is not a SEBI
 * registration and is never treated as one. Statements of requirements below are a checklist to verify against
 * the current regulations before any activation, not legal advice.
 */

export const ITEM_KINDS = [
  { id: "nism_xv_ra", label: "NISM Series XV — Research Analyst certification", group: "Certifications", expires: true },
  { id: "nism_xa_ia", label: "NISM Series X-A — Investment Adviser (Level 1) certification", group: "Certifications", expires: true },
  { id: "nism_xb_ia", label: "NISM Series X-B — Investment Adviser (Level 2) certification", group: "Certifications", expires: true },
  { id: "sebi_ra", label: "SEBI Research Analyst registration", group: "Registrations", expires: true },
  { id: "sebi_ia", label: "SEBI Investment Adviser registration", group: "Registrations", expires: true },
  { id: "supervisory_body", label: "Supervisory-body enlistment (RAASB / IAASB, as applicable)", group: "Registrations", expires: true },
  { id: "algo_provider", label: "Algo-provider empanelment with the exchange(s)", group: "Algorithmic trading", expires: true },
  { id: "broker_agreement", label: "Broker agreement (broker-hosted algo arrangement)", group: "Algorithmic trading", expires: true },
  { id: "exchange_approval", label: "Exchange approval", group: "Algorithmic trading", expires: true },
  { id: "strategy_registration", label: "Strategy registration (exchange strategy id)", group: "Algorithmic trading", expires: false },
  { id: "strategy_version", label: "Approved strategy version", group: "Algorithmic trading", expires: false },
  { id: "blackbox_report", label: "Black-box algorithm research report", group: "Algorithmic trading", expires: false },
  { id: "research_records", label: "Research records (retention policy and location)", group: "Records", expires: false },
  { id: "disclosures", label: "Disclosure documentation", group: "Records", expires: false },
  { id: "asset_classes", label: "Permitted asset classes", group: "Scope", expires: false },
  { id: "jurisdictions", label: "Permitted jurisdictions", group: "Scope", expires: false },
  { id: "infrastructure", label: "Infrastructure compliance", group: "Technology", expires: true },
  { id: "hosting", label: "Hosting requirements", group: "Technology", expires: false },
  { id: "cybersecurity", label: "Cybersecurity assessment", group: "Technology", expires: true },
  { id: "audit_report", label: "Audit report", group: "Technology", expires: true },
  { id: "renewal", label: "Regulatory renewal date", group: "Records", expires: true },
  { id: "incident", label: "Incident report", group: "Records", expires: false },
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number]["id"];
const KIND_IDS = new Set<string>(ITEM_KINDS.map((k) => k.id));

export type Entry = {
  id: string; kind: ItemKind; title: string; reference: string; issuer: string; issuedOn: string | null; validUntil: string | null; notes: string;
  recordedAt: string; recordedBy: string;
  /** Independent verification is a separate, audited step (verifier, evidence and date); recording never verifies. */
  verification: { by: string; evidence: string; at: string } | null;
};
export type EntryStatus = "recorded" | "verified" | "expiring" | "expired";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const str = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n) : "");
/** Validates an entry from the form. Verification can never be supplied here. */
export function sanitizeEntry(input: unknown, by: string, now: Date): Entry {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (typeof o.kind !== "string" || !KIND_IDS.has(o.kind)) throw new Error("Choose a register item.");
  const title = str(o.title, 160);
  if (!title) throw new Error("A title is required.");
  const date = (v: unknown) => (typeof v === "string" && ISO.test(v) ? v : null);
  const id = typeof o.id === "string" && /^c[a-z0-9]{6,20}$/.test(o.id) ? o.id : `c${now.getTime().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  return { id, kind: o.kind as ItemKind, title, reference: str(o.reference, 120), issuer: str(o.issuer, 120), issuedOn: date(o.issuedOn), validUntil: date(o.validUntil), notes: str(o.notes, 1000), recordedAt: now.toISOString(), recordedBy: by, verification: null };
}

export function entryStatus(e: Entry, now: Date): EntryStatus {
  const today = now.toISOString().slice(0, 10);
  if (e.validUntil && e.validUntil < today) return "expired";
  if (e.validUntil && (new Date(`${e.validUntil}T00:00:00Z`).getTime() - now.getTime()) / 86_400_000 <= 60) return e.verification ? "expiring" : "recorded";
  return e.verification ? "verified" : "recorded";
}

// ---------------------------------------------------------------- requirement categories
export type Category = { id: string; label: string; needs: ItemKind[]; note: string };
/** What each kind of service needs on the register before an activation request can even be made. */
export const CATEGORIES: Category[] = [
  { id: "analytics", label: "General charting and analytics", needs: [], note: "Analytics without buy/sell recommendations. Keep disclaimers; verify that no feature crosses into research or advice." },
  { id: "public_research", label: "Public securities research", needs: ["nism_xv_ra", "sebi_ra", "supervisory_body", "research_records", "disclosures"], note: "Research recommendations to the public need SEBI Research Analyst registration; NISM XV certification alone is not sufficient." },
  { id: "personal_advice", label: "Personalised investment advice", needs: ["nism_xa_ia", "nism_xb_ia", "sebi_ia", "supervisory_body", "disclosures", "research_records"], note: "Advice tailored to a client needs SEBI Investment Adviser registration and its conduct requirements." },
  { id: "personal_algo", label: "Personal algorithmic trading (owner's own account)", needs: ["broker_agreement", "strategy_registration", "cybersecurity"], note: "Retail algo orders go through the broker's framework (API registration, static IP, order-rate thresholds and strategy tagging as applicable). Verify the broker's current requirements." },
  { id: "public_algo", label: "Public algo-provider services", needs: ["algo_provider", "broker_agreement", "exchange_approval", "strategy_registration", "strategy_version", "infrastructure", "hosting", "cybersecurity", "audit_report", "disclosures"], note: "Provided through broker-hosted arrangements with exchange-registered strategies. Customers logging in with their own broker account does not remove the algo-provider obligations." },
  { id: "blackbox", label: "Black-box strategies", needs: ["algo_provider", "sebi_ra", "blackbox_report", "strategy_registration", "strategy_version", "research_records", "disclosures"], note: "Strategies whose logic is not disclosed to the user carry additional research-analyst and reporting obligations." },
  { id: "regulated_execution", label: "Other regulated execution", needs: ["exchange_approval", "broker_agreement", "infrastructure", "cybersecurity", "audit_report"], note: "Any execution on behalf of others needs the applicable intermediary registration; third-party account execution stays disabled." },
  { id: "forex_crypto", label: "Forex and cryptocurrency services", needs: ["jurisdictions", "asset_classes", "disclosures"], note: "Residents may trade forex only in permitted exchange-traded currency derivatives; crypto services have separate tax, reporting and registration rules. Securities approvals do not cover either." },
];

export function categoryReadiness(c: Category, entries: readonly Entry[], now: Date): { item: ItemKind; status: EntryStatus | "missing" }[] {
  return c.needs.map((item) => {
    const sts = entries.filter((e) => e.kind === item).map((e) => entryStatus(e, now));
    const best = (["verified", "expiring", "recorded", "expired"] as const).find((s) => sts.includes(s));
    return { item, status: best ?? "missing" };
  });
}

// ---------------------------------------------------------------- feature gates
export type GateState = "RETAINED" | "DISABLED" | "OWNER ONLY" | "DISABLED PENDING SEPARATE AUTHORIZATION";
export const FEATURE_GATES = [
  { id: "public_analytics", label: "Public analytical tools", state: "RETAINED", category: "analytics" },
  { id: "public_actionable_research", label: "Public actionable research recommendations", state: "DISABLED", category: "public_research" },
  { id: "public_personal_advice", label: "Public personalised investment advice", state: "DISABLED", category: "personal_advice" },
  { id: "owner_research", label: "Private owner research", state: "OWNER ONLY", category: null },
  { id: "owner_paper", label: "Private owner paper trading", state: "OWNER ONLY", category: null },
  { id: "owner_live", label: "Private owner live execution", state: "DISABLED PENDING SEPARATE AUTHORIZATION", category: "personal_algo" },
  { id: "public_xalgo", label: "Public XAlgo", state: "DISABLED", category: "public_algo" },
  { id: "public_blackbox", label: "Public black-box algorithm subscriptions", state: "DISABLED", category: "blackbox" },
  { id: "third_party_execution", label: "Third-party account execution", state: "DISABLED", category: "regulated_execution" },
] as const satisfies readonly { id: string; label: string; state: GateState; category: string | null }[];
export type GateId = (typeof FEATURE_GATES)[number]["id"];

/**
 * The effective state of a gate. Deliberately takes NO register, plan or activation input: recording or verifying a
 * certificate, a subscription change or an approved activation request cannot change it. Changing a gate is a
 * reviewed code change plus a deployment.
 */
export function effectiveGate(id: GateId): GateState {
  return FEATURE_GATES.find((g) => g.id === id)!.state;
}
/** Restricted gates: never available to the public or through a subscription. */
export const RESTRICTED: ReadonlySet<GateId> = new Set(FEATURE_GATES.filter((g) => g.state !== "RETAINED").map((g) => g.id));

// ---------------------------------------------------------------- activation workflow
export type Activation = { id: string; gate: GateId; requestedAt: string; requestedBy: string; reason: string; prerequisites: { item: ItemKind; status: EntryStatus | "missing" }[]; status: "blocked: prerequisites" | "recorded: awaiting regulatory verification and a code change"; };
/**
 * Records an activation request. Prerequisites must all be independently verified (not merely recorded); even when
 * they are, the request is only RECORDED — the gate stays as it is until a reviewed release changes it.
 */
export function requestActivation(gate: GateId, entries: readonly Entry[], by: string, reason: string, now: Date): Activation {
  const g = FEATURE_GATES.find((x) => x.id === gate);
  if (!g) throw new Error("Unknown feature gate.");
  if (g.state === "RETAINED" || g.state === "OWNER ONLY") throw new Error("This feature is not a restricted public function.");
  const cat = CATEGORIES.find((c) => c.id === g.category)!;
  const prerequisites = categoryReadiness(cat, entries, now);
  const ready = prerequisites.length > 0 && prerequisites.every((p) => p.status === "verified" || p.status === "expiring");
  return { id: `a${now.getTime().toString(36)}`, gate, requestedAt: now.toISOString(), requestedBy: by, reason: reason.slice(0, 500), prerequisites, status: ready ? "recorded: awaiting regulatory verification and a code change" : "blocked: prerequisites" };
}

// ---------------------------------------------------------------- subscriptions and ordinary entitlements
export const PLAN_IDS = ["trial", "essential", "plus", "premium", "ultimate"] as const;
export type PlanId = (typeof PLAN_IDS)[number];
export type Entitlements = { indicators: number | null; layouts: number; screener: "basic" | "advanced"; optionsScreener: "none" | "basic" | "advanced"; strategyLab: boolean; xscript: "none" | "basic" | "advanced"; aiReports: "limited" | "standard" | "extended" | "highest"; portfolioRisk: boolean; paperTrading: boolean };
const ENT: Record<PlanId, Entitlements> = {
  trial: { indicators: 5, layouts: 1, screener: "advanced", optionsScreener: "basic", strategyLab: true, xscript: "basic", aiReports: "limited", portfolioRisk: false, paperTrading: true },
  essential: { indicators: 2, layouts: 1, screener: "basic", optionsScreener: "none", strategyLab: false, xscript: "none", aiReports: "limited", portfolioRisk: false, paperTrading: true },
  plus: { indicators: 5, layouts: 1, screener: "advanced", optionsScreener: "basic", strategyLab: false, xscript: "basic", aiReports: "standard", portfolioRisk: false, paperTrading: true },
  premium: { indicators: 10, layouts: 2, screener: "advanced", optionsScreener: "advanced", strategyLab: true, xscript: "basic", aiReports: "extended", portfolioRisk: true, paperTrading: true },
  ultimate: { indicators: null, layouts: 10, screener: "advanced", optionsScreener: "advanced", strategyLab: true, xscript: "advanced", aiReports: "highest", portfolioRisk: true, paperTrading: true },
};
export const planOf = (plan: string): PlanId => ((PLAN_IDS as readonly string[]).includes(plan.toLowerCase()) ? (plan.toLowerCase() as PlanId) : "trial");
/** Ordinary features follow the plan automatically. The result type has no field for any restricted or owner-only feature. */
export function entitlementsFor(plan: string, trialEndsAt: Date | null, now: Date): { plan: PlanId; valid: boolean; features: Entitlements } {
  const p = planOf(plan);
  const valid = p !== "trial" || trialEndsAt === null || trialEndsAt > now;
  return { plan: p, valid, features: valid ? ENT[p] : ENT.essential };
}

// ---------------------------------------------------------------- authorisation layers
export const LAYERS = [
  { layer: "Frontend", how: "Admin navigation is rendered only for administrators; private pages return 404 (notFound) to everyone else.", files: ["components/terminal-nav.tsx", "app/(terminal)/agent/xalgo/page.tsx", "app/(terminal)/admin/compliance/page.tsx"] },
  { layer: "Backend", how: "Server pages check isAdmin and the ACTIONABLE_RECOMMENDATIONS flag before reading any private data.", files: ["app/(terminal)/agent/xintelligence/page.tsx", "lib/agent/http.ts"] },
  { layer: "API", how: "Owner routes use adminHandler (session + admin + flag); the out-of-band stop uses a constant-time bearer secret and can only stop.", files: ["lib/agent/http.ts", "app/api/agent/xalgo/route.ts", "app/api/emergency/xalgo/route.ts"] },
  { layer: "Database", how: "Rows are scoped to the owner's user id; xalgo_orders CHECK (live = false); archives and order events are append-only.", files: ["lib/migrations/018-xalgo-orders.ts", "lib/migrations/017-recommendation-archive.ts"] },
  { layer: "Background worker", how: "Scheduler routes need CRON_SECRET and refuse to run agents unless the actionable flag is on.", files: ["app/api/cron/agent/route.ts", "lib/cron-auth.ts"] },
  { layer: "Notification service", how: "Telegram alerts go only to the owner's configured chat and need the agents flag; the webhook checks Telegram's secret token.", files: ["app/api/agent/telegram/route.ts"] },
  { layer: "Chat SDK", how: "XIntelligence chat is an admin route over verified research only; execution requests are refused and audited.", files: ["app/api/agent/xintelligence/chat/route.ts", "lib/intelligence/xi/chat-intents.ts"] },
  { layer: "Broker integration", how: "Adapters have no order endpoints; XAlgo live adapters throw LiveExecutionDisabled; Dhan sync is GET-only; LIVE_EXECUTION cannot be enabled.", files: ["lib/brokers/adapters.ts", "lib/xalgo/broker.ts", "lib/xalgo/dhan-readonly.ts", "lib/flags.ts"] },
] as const;
