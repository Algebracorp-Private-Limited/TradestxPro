import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  CATEGORIES, categoryReadiness, effectiveGate, entitlementsFor, entryStatus, FEATURE_GATES, ITEM_KINDS, LAYERS, PLAN_IDS, requestActivation, RESTRICTED, sanitizeEntry, type Entry,
} from "../lib/compliance/register.ts";

const NOW = new Date("2026-12-24T06:00:00Z");
const entry = (kind: string, o: Partial<Entry> = {}): Entry => ({ ...sanitizeEntry({ kind, title: kind }, "user:1", NOW), ...o });
const verified = (kind: string, o: Partial<Entry> = {}) => entry(kind, { verification: { by: "compliance officer", evidence: "SEBI public register checked", at: NOW.toISOString() }, ...o });

test("feature gates match the specification exactly", () => {
  const want: Record<string, string> = {
    public_analytics: "RETAINED", public_actionable_research: "DISABLED", public_personal_advice: "DISABLED", owner_research: "OWNER ONLY", owner_paper: "OWNER ONLY",
    owner_live: "DISABLED PENDING SEPARATE AUTHORIZATION", public_xalgo: "DISABLED", public_blackbox: "DISABLED", third_party_execution: "DISABLED",
  };
  assert.deepEqual(Object.fromEntries(FEATURE_GATES.map((g) => [g.id, effectiveGate(g.id)])), want);
  assert.equal(effectiveGate.length, 1, "effectiveGate takes only the gate id: no register, plan or activation input");
});

test("recording or verifying certifications and registrations never unlocks a gate", () => {
  const before = FEATURE_GATES.map((g) => effectiveGate(g.id));
  const everything = ITEM_KINDS.map((k) => verified(k.id, { validUntil: "2030-01-01" }));
  for (const g of FEATURE_GATES.filter((x) => x.state !== "RETAINED" && x.state !== "OWNER ONLY")) {
    const a = requestActivation(g.id, everything, "user:1", "test", NOW);
    assert.match(a.status, /recorded: awaiting regulatory verification and a code change/);
  }
  assert.deepEqual(FEATURE_GATES.map((g) => effectiveGate(g.id)), before);
  const src = readFileSync("lib/compliance/server.ts", "utf8") + readFileSync("app/api/admin/compliance/route.ts", "utf8");
  assert.ok(!/process\.env|TXP_FLAG|isEnabled\(/.test(src), "compliance code never reads or writes deployment flags");
});

test("recorded entries are unverified; NISM certification never satisfies a SEBI registration requirement", () => {
  const e = sanitizeEntry({ kind: "nism_xv_ra", title: "NISM XV", verification: { by: "x", evidence: "y", at: "z" } }, "user:1", NOW);
  assert.equal(e.verification, null, "verification cannot be supplied when recording");
  assert.equal(entryStatus(e, NOW), "recorded");
  const research = CATEGORIES.find((c) => c.id === "public_research")!;
  const r = categoryReadiness(research, [verified("nism_xv_ra")], NOW);
  assert.equal(r.find((x) => x.item === "sebi_ra")!.status, "missing");
  const a = requestActivation("public_actionable_research", [verified("nism_xv_ra"), entry("sebi_ra")], "user:1", "", NOW);
  assert.equal(a.status, "blocked: prerequisites", "a recorded but unverified registration does not satisfy the prerequisite");
  assert.throws(() => sanitizeEntry({ kind: "made_up", title: "x" }, "u", NOW), /register item/);
  assert.throws(() => requestActivation("owner_research", [], "u", "", NOW), /not a restricted public function/);
});

test("expiry: expired entries do not count; entries near expiry are flagged", () => {
  assert.equal(entryStatus(verified("sebi_ra", { validUntil: "2026-12-01" }), NOW), "expired");
  assert.equal(entryStatus(verified("sebi_ra", { validUntil: "2027-01-15" }), NOW), "expiring");
  assert.equal(entryStatus(verified("sebi_ra", { validUntil: "2028-01-15" }), NOW), "verified");
  const cat = CATEGORIES.find((c) => c.id === "personal_algo")!;
  const a = requestActivation("owner_live", cat.needs.map((k) => verified(k, { validUntil: "2026-11-30" })), "u", "", NOW);
  assert.equal(a.status, "blocked: prerequisites");
});

test("register covers every listed item and requirement category; algo-provider duties are not waived by customer broker logins", () => {
  for (const k of ["nism_xv_ra", "nism_xa_ia", "nism_xb_ia", "sebi_ra", "sebi_ia", "supervisory_body", "algo_provider", "broker_agreement", "exchange_approval", "strategy_registration", "strategy_version", "blackbox_report", "research_records", "disclosures", "asset_classes", "jurisdictions", "infrastructure", "hosting", "cybersecurity", "audit_report", "renewal", "incident"])
    assert.ok(ITEM_KINDS.some((i) => i.id === k), k);
  assert.equal(CATEGORIES.length, 8);
  assert.match(CATEGORIES.find((c) => c.id === "public_algo")!.note, /own broker account does not remove/);
  for (const g of FEATURE_GATES) if (g.category) assert.ok(CATEGORIES.some((c) => c.id === g.category), g.id);
});

test("subscriptions: plans change ordinary features only; no plan can carry an owner-only or regulated feature", () => {
  const restrictedWords = /recommend|advice|xalgo|live|execution|black|owner|actionable|third/i;
  for (const p of PLAN_IDS) {
    const e = entitlementsFor(p, null, NOW);
    for (const k of Object.keys(e.features)) assert.doesNotMatch(k, restrictedWords, `${p}.${k}`);
  }
  assert.equal(entitlementsFor("ultimate", null, NOW).features.indicators, null);
  assert.equal(entitlementsFor("essential", null, NOW).features.indicators, 2);
  assert.equal(entitlementsFor("PREMIUM", null, NOW).features.layouts, 2);
  const expired = entitlementsFor("trial", new Date("2026-12-01"), NOW);
  assert.equal(expired.valid, false); assert.deepEqual(expired.features, entitlementsFor("essential", null, NOW).features);
  assert.equal(entitlementsFor("enterprise-hack", null, NOW).plan, "trial", "unknown plans get trial features, never more");
  // Upgrading every plan leaves every gate where it was.
  assert.ok([...RESTRICTED].every((g) => effectiveGate(g) !== "RETAINED"));
});

test("authorisation is enforced at all eight layers", () => {
  assert.deepEqual(LAYERS.map((l) => l.layer), ["Frontend", "Backend", "API", "Database", "Background worker", "Notification service", "Chat SDK", "Broker integration"]);
  for (const l of LAYERS) for (const f of l.files) assert.ok(existsSync(f), `${l.layer}: ${f}`);
  const src = (f: string) => readFileSync(f, "utf8");
  assert.match(src("components/terminal-nav.tsx"), /ADMIN_LINKS/);
  for (const p of ["app/(terminal)/agent/xalgo/page.tsx", "app/(terminal)/admin/compliance/page.tsx", "app/(terminal)/admin/monitor/page.tsx", "app/(terminal)/admin/database/page.tsx"]) assert.match(src(p), /if \(!isAdmin\(user\)\) notFound\(\)/, p);
  assert.match(src("app/api/agent/xalgo/route.ts"), /adminHandler/);
  assert.match(src("app/api/admin/compliance/route.ts"), /if \(!isAdmin\(user\)\) return fail\("Not found\.", 404\)/);
  assert.match(src("lib/migrations/018-xalgo-orders.ts"), /CHECK \(live = false\)/);
  assert.match(src("app/api/cron/agent/route.ts"), /agentsEnabled/);
  assert.match(src("app/api/agent/telegram/route.ts"), /x-telegram-bot-api-secret-token/);
  assert.match(src("app/api/agent/xintelligence/chat/route.ts"), /execution_refused/);
  assert.match(src("lib/xalgo/broker.ts"), /LiveExecutionDisabled/);
  assert.match(src("lib/flags.ts"), /if \(flag === "LIVE_EXECUTION"\) return false/);
});
