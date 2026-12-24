import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MANDATORY_TESTS, STAGES } from "../lib/xi-acceptance.ts";
import { isEnabled } from "../lib/flags.ts";

const SPEC = ["Unit tests", "Integration tests", "Regression tests", "Database migration tests", "Owner-only authorization tests", "User entitlement tests", "Chart overlay preference tests", "Technical indicator consistency tests", "Chart pattern tests", "Greeks calculation tests", "Payoff calculation tests", "Futures calculation tests", "Historical replay tests", "No-repainting tests", "No-look-ahead-bias tests", "Missing-data tests", "Stale-data tests", "Duplicate recommendation tests", "Immutable recommendation history tests", "Cross-day monitoring tests", "AI provider outage tests", "Broker disconnection tests", "Scheduler failure tests", "Worker restart tests", "Order idempotency tests using simulation", "Partial-fill reconciliation tests using simulation", "Paper trading tests", "Risk-limit tests", "Emergency control tests", "Security tests", "Mobile interface tests", "Desktop interface tests"];

test("every mandatory test category from the programme is in the register", () => {
  assert.deepEqual(MANDATORY_TESTS.map((m) => m.label), SPEC);
});

test("every piece of evidence names a test that exists in the repository", () => {
  for (const m of MANDATORY_TESTS) {
    assert.ok(m.evidence.length > 0, m.id);
    for (const ev of m.evidence) {
      assert.ok(existsSync(ev.file), `${m.id}: ${ev.file} is missing`);
      const names = [...readFileSync(ev.file, "utf8").matchAll(/^\s*test\(\s*(?:`\[\$\{ENGINE\}\] )?["`]?([^"`\n]+)/gm)].map((x) => x[1]);
      assert.ok(names.some((n) => n.includes(ev.test)), `${m.id}: no test named "${ev.test}" in ${ev.file}`);
    }
  }
});

test("stages cover XI.01–XI.25 once each, and every package document exists", () => {
  const pk = STAGES.flatMap((s) => s.packages);
  assert.deepEqual(pk, Array.from({ length: 25 }, (_, i) => `XI.${String(i + 1).padStart(2, "0")}`));
  for (const d of STAGES.flatMap((s) => s.docs)) assert.ok(existsSync(`docs/project/${d}.md`), d);
});

test("live execution remains disabled throughout", () => {
  assert.equal(isEnabled("LIVE_EXECUTION", { TXP_FLAG_LIVE_EXECUTION: "1" }), false);
  assert.match(readFileSync("lib/migrations/018-xalgo-orders.ts", "utf8"), /CHECK \(live = false\)/);
});

test("handler routes use the parsed body: userHandler/adminHandler already consume req.json()", () => {
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name === "route.ts" ? [join(d, e.name)] : []));
  const bad = walk("app/api").filter((f) => { const s = readFileSync(f, "utf8"); return /(userHandler|adminHandler)\(/.test(s) && /req\.json\(/.test(s); });
  assert.deepEqual(bad, [], `these routes read the body a second time and always see null: ${bad.join(", ")}`);
});
