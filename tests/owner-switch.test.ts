// XI.25A.08 owner-only private research switch.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { agentCryptoGate, agentDecision, agentGate, agentMode, ownerPrivateResearch } from "../lib/agent/owner-gate.ts";
import { gate, present } from "../lib/intelligence/present.ts";

const OWNER = { TXP_OWNER_PRIVATE_RESEARCH: "1" };
const PUBLIC_ON = { TXP_FLAG_ACTIONABLE_RECOMMENDATIONS: "1" };

test("switch values: only 1 or true turn it on", () => {
  for (const v of ["1", "true", "TRUE", " 1 "]) assert.equal(ownerPrivateResearch({ TXP_OWNER_PRIVATE_RESEARCH: v }), true, v);
  for (const v of [undefined, "", "0", "false", "on", "yes"]) assert.equal(ownerPrivateResearch({ TXP_OWNER_PRIVATE_RESEARCH: v }), false, String(v));
});

test("modes: the platform flag wins; the owner switch alone is owner mode; neither is off", () => {
  assert.equal(agentMode({}), "off");
  assert.equal(agentMode(OWNER), "owner");
  assert.equal(agentMode(PUBLIC_ON), "platform");
  assert.equal(agentMode({ ...OWNER, ...PUBLIC_ON }), "platform");
});

test("access: owner mode admits only the owner; every other administrator and user gets 404", () => {
  assert.equal(agentDecision("owner", true, true), "on");
  assert.equal(agentDecision("owner", true, false), "hidden", "an administrator is not the owner");
  assert.equal(agentDecision("owner", false, false), "hidden");
  assert.equal(agentDecision("platform", true, false), "on");
  assert.equal(agentDecision("platform", false, false), "hidden");
  assert.equal(agentDecision("off", true, true), "off");
  assert.equal(agentDecision("off", false, false), "hidden");
});

test("presentation: the owner switch never widens the public gate; the agents' own gate carries levels", () => {
  const plan = { entry: 100, stop: 95, targets: [110], positionSize: 10, explanation: "x" };
  assert.deepEqual(gate(OWNER), { actionable: false, personalized: false, research: false }, "public pages stay restricted");
  const pub = present(plan, gate(OWNER)) as Record<string, unknown>;
  assert.equal(pub.entry, undefined);
  assert.equal(pub.stop, undefined);
  assert.deepEqual(agentGate(OWNER), { actionable: true, personalized: true, research: true });
  const own = present(plan, agentGate(OWNER)) as Record<string, unknown>;
  assert.equal(own.entry, 100);
  assert.equal(own.stop, 95);
  assert.deepEqual(agentGate({}), gate({}), "without the switch the agents follow the platform flags");
});

test("crypto levels still need CRYPTO_RECOMMENDATIONS in owner mode", () => {
  assert.deepEqual(agentCryptoGate(OWNER), { actionable: false, personalized: false });
  assert.deepEqual(agentCryptoGate({ ...OWNER, TXP_FLAG_CRYPTO_RECOMMENDATIONS: "1" }), { actionable: true, personalized: true });
});

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = path.join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });

test("wiring: every agent page, agent API and the agents' servers go through the owner-aware checks", () => {
  const pages = walk("app/(terminal)/agent").filter((f) => f.endsWith("page.tsx"));
  assert.ok(pages.length >= 22);
  for (const f of pages) {
    const s = readFileSync(f, "utf8");
    assert.ok(!/agentsEnabled\(\)/.test(s), `${f} uses the user-less check`);
    if (/AGENTS_OFF/.test(s)) assert.match(s, /agentAccess\(user\)[\s\S]*access === "hidden"\) notFound\(\)/, f);
  }
  const http = readFileSync("lib/agent/http.ts", "utf8");
  assert.match(http, /const access = await agentAccess\(args\.user\);\s*if \(access === "hidden"\) return fail\("Not found\.", 404\);/);
  assert.match(http, /o\.id === user\.id/);
  assert.match(http, /agent\.owner_only\.denied/);
  for (const f of walk("lib/intelligence/xi").filter((x) => x.endsWith("-server.ts"))) {
    const s = readFileSync(f, "utf8");
    assert.ok(!/\bgate\(\)/.test(s) && !/\bcryptoGate\(\)/.test(s), `${f} uses the public gate`);
  }
  assert.ok(!/\bgate\(\)/.test(readFileSync("app/(terminal)/agent/xintelligence/centre/page.tsx", "utf8")));
  // Public routes keep the public gate.
  for (const f of walk("app/api/intelligence").filter((x) => x.endsWith(".ts"))) assert.ok(!/agentGate/.test(readFileSync(f, "utf8")), `${f} must not use the agent gate`);
});

test("live execution stays hard-disabled whatever the switches say", async () => {
  const { isEnabled } = await import("../lib/flags.ts");
  assert.equal(isEnabled("LIVE_EXECUTION", { ...OWNER, ...PUBLIC_ON, TXP_FLAG_LIVE_EXECUTION: "1" }), false);
});

test("menu and page titles: agent links and titles only for users who may open the agents, without audit noise", () => {
  const nav = readFileSync("components/terminal-nav.tsx", "utf8");
  assert.match(nav, /agents \? ADMIN_GROUPS : ADMIN_GROUPS\.filter\(\(g\) => !isAgent\(g\.link\)\)/);
  assert.match(readFileSync("app/(terminal)/layout.tsx", "utf8"), /agents=\{\(await agentAccess\(user, false\)\) === "on"\}/);
  for (const f of walk("app/(terminal)/agent").filter((x) => x.endsWith("page.tsx"))) {
    const s = readFileSync(f, "utf8");
    if (/generateMetadata/.test(s)) assert.match(s, /agentAccess\(await getSessionUser\(\), false\)\) === "on" \?/, f);
  }
});
