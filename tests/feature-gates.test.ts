// 4.1A.5.4: every application path enforces the regulatory feature gates. Static audit of the route sources
// (the gates themselves are unit-tested in intelligence-safety.test.ts and present() tests).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isEnabled, FLAGS } from "../lib/flags.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
function routes(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((n) => {
    const p = join(dir, n);
    return statSync(join(ROOT, p)).isDirectory() ? routes(p) : n === "route.ts" ? [p] : [];
  });
}
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");
const FLAG_CALL = /requireFlag\("([A-Z_]+)"\)|isEnabled\("([A-Z_]+)"\)/;

test("gates: every /api/intelligence route checks a flag, and plan-producing routes apply the presentation gate", () => {
  const list = routes("app/api/intelligence");
  assert.ok(list.length >= 30);
  for (const r of list) {
    const s = src(r);
    assert.match(s, /userHandler/, `${r} requires sign-in`);
    assert.match(s, FLAG_CALL, `${r} checks a feature flag`);
    // Anything that returns setups, plans or levels must go through gate()/present()
    if (/analyzeEquity|analyzeContract|analyzeFutures|evaluateStrategies|optimizeStrategies|buildChartSpec/.test(s)) assert.match(s, /gate\(\)/, `${r} applies the presentation gate`);
  }
});

test("gates: agents are admin-only AND need ACTIONABLE_RECOMMENDATIONS or the owner-only switch, including cron and Telegram", () => {
  for (const r of routes("app/api/agent").filter((p) => !p.includes("telegram/route.ts") || p.includes("setup"))) assert.match(src(r), /adminHandler/, r);
  assert.match(src("lib/agent/http.ts"), /agentsEnabled = \(\) => agentMode\(\) !== "off"/);
  assert.match(src("lib/agent/owner-gate.ts"), /if \(isEnabled\("ACTIONABLE_RECOMMENDATIONS", env\)\) return "platform";\s*return ownerPrivateResearch\(env\) \? "owner" : "off";/);
  assert.match(src("lib/agent/http.ts"), /if \(access === "hidden"\) return fail\("Not found\.", 404\);\s*if \(access === "off"\) return fail\(AGENTS_OFF, 403\)/);
  assert.match(src("app/api/cron/agent/route.ts"), /if \(!agentsEnabled\(\)\)/);
  assert.match(src("app/api/agent/telegram/route.ts"), /agentsEnabled/);
  assert.match(src("app/api/agent/telegram/route.ts"), /x-telegram-bot-api-secret-token/);
});

test("gates: background scans, paper trading and the market narrative", () => {
  assert.match(src("app/api/intelligence/paper/route.ts"), /requireFlag\("PAPER_TRADING"\)/);
  assert.match(src("app/api/ai/analysis/route.ts"), /requireFlag\("MARKET_ANALYTICS"\)/);
  assert.match(src("app/api/intelligence/plans/route.ts"), /!gate\(\)\.actionable\) return fail/);
  assert.match(src("lib/intelligence/market-scan/jobs.ts"), /applyEquityValidation/);
});

test("gates: defaults: only demos and analytics are on; live execution can never be enabled", () => {
  const on = (Object.keys(FLAGS) as (keyof typeof FLAGS)[]).filter((f) => isEnabled(f, {}));
  assert.deepEqual(on.sort(), ["EDUCATIONAL_DEMOS", "MARKET_ANALYTICS"]);
  assert.equal(isEnabled("LIVE_EXECUTION", { TXP_FLAG_LIVE_EXECUTION: "1" }), false);
  // No broker adapter calls an order-placement endpoint (paper orders are simulated in the database).
  for (const f of readdirSync(join(ROOT, "lib/brokers"))) assert.doesNotMatch(src(`lib/brokers/${f}`), /placeorder|place_order|\/orders\b|order\/place|orders\/regular/i, f);
});
