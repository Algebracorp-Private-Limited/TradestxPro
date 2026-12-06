// Package 6 (4.1A.4.6): every options and futures module uses the same rate, day count and expiry time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { RISK_FREE_RATE, daysToExpiryAt, yearsToExpiryAt } from "../lib/options/conventions.ts";
import { yearsToExpiry } from "../lib/options/bs.ts";
import { RISK_FREE as AGENT_RATE } from "../lib/agent/payoff.ts";
import { RISK_FREE as FUTURES_RATE, daysToExpiry } from "../lib/quant/futures.ts";
import { yearsTo } from "../lib/intelligence/options/contract.ts";
import { localOption } from "../lib/quant/router.ts";
import { bsPrice } from "../lib/options/bs.ts";

test("one risk-free rate everywhere", () => {
  assert.equal(RISK_FREE_RATE, 0.065);
  assert.equal(AGENT_RATE, RISK_FREE_RATE);
  assert.equal(FUTURES_RATE, RISK_FREE_RATE);
  // A contract without an explicit rate is priced at the shared rate by the router's TypeScript path.
  const c = { underlying: 22000, strike: 22200, days: 14, right: "CE" as const, sigma: 0.15 };
  assert.ok(Math.abs(localOption(c).price! - bsPrice({ S: 22000, K: 22200, T: 14 / 365, r: RISK_FREE_RATE, q: 0, sigma: 0.15, right: "CE" })) < 1e-9);
});

test("no module carries its own copy of the rate or the expiry instant", () => {
  const files: string[] = [];
  const walk = (d: string) => readdirSync(d).forEach((f) => {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.tsx?$/.test(f)) files.push(p);
  });
  ["lib", "app", "components"].forEach(walk);
  const allowed = new Set(["lib/options/conventions.ts", "lib/quant/types.gen.ts", "lib/quant/verify.ts", "lib/options/bs.ts"]);
  const offenders = files.filter((f) => !allowed.has(f)).filter((f) => {
    const s = readFileSync(f, "utf8");
    return /\b0\.065\b/.test(s) || /T10:00:00Z`\)\s*-\s*now/.test(s) || /T15:30:00\+05:30`\);\s*\n\s*return Math\.max/.test(s);
  });
  assert.deepEqual(offenders, [], "use lib/options/conventions.ts");
});

test("time-to-expiry helpers agree: 15:30 IST, calendar days / 365", () => {
  const now = new Date("2026-12-01T04:00:00Z"); // 09:30 IST
  const want = (Date.parse("2026-12-24T10:00:00Z") - now.getTime()) / 86_400_000;
  assert.equal(daysToExpiryAt("2026-12-24", now), want);
  assert.equal(daysToExpiry("2026-12-24", now), want);
  for (const y of [yearsToExpiry("2026-12-24", now), yearsTo("2026-12-24", now), yearsToExpiryAt("2026-12-24", now)]) assert.equal(y, want / 365);
  assert.equal(yearsToExpiryAt("2026-11-01", now), 0, "never negative");
});
