import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expectedEodSession, runReadiness, SCHEDULED_CRONS, summarise, type ReadinessCheck } from "../lib/readiness.ts";
import { MIGRATIONS } from "../lib/migrations/index.ts";
import { noDbReason, scratchDb } from "./helpers/test-db.ts";

test("readiness: scheduled crons match vercel.json", () => {
  const v = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")) as { crons: { path: string; schedule: string }[] };
  assert.deepEqual(
    v.crons.map((c) => `${c.path} ${c.schedule}`).sort(),
    SCHEDULED_CRONS.map((c) => `${c.path} ${c.schedule}`).sort(),
  );
});

test("readiness: expected EOD session waits for the evening load", () => {
  assert.equal(expectedEodSession(new Date("2026-11-30T12:30:00Z")), "2026-11-27", "Mon 18:00 IST: Friday's files are the latest due");
  assert.equal(expectedEodSession(new Date("2026-11-30T17:00:00Z")), "2026-11-30", "Mon 22:30 IST: Monday's files are due");
  assert.equal(expectedEodSession(new Date("2026-11-29T06:00:00Z")), "2026-11-27", "Sunday → Friday");
});

const byId = (cs: ReadinessCheck[], id: string) => {
  const c = cs.find((x) => x.id === id);
  assert.ok(c, `check ${id} present`);
  return c!;
};

test("readiness: live checks against a database", { skip: noDbReason }, async () => {
  const { sql } = await scratchDb("readiness");
  try {
    const now = new Date("2026-11-30T17:00:00Z"); // Mon 22:30 IST
    const env = { DATABASE_URL: "x", BROKER_ENC_KEY: "x", ADMIN_EMAILS: "a@b.c", RESEND_API_KEY: "secret-value-123", EMAIL_FROM: "x", ANTHROPIC_API_KEY: "sk-secret-value", TXP_FLAG_ACTIONABLE_RECOMMENDATIONS: "1" };

    // Nothing recorded yet: migrations are pending, data is absent.
    let cs = await runReadiness(sql, { env, now });
    assert.equal(byId(cs, "migrations").status, "not-configured");
    assert.equal(byId(cs, "eod-equity").status, "not-configured");
    assert.equal(byId(cs, "cron-secret").status, "not-configured");
    assert.equal(byId(cs, "ai-anthropic").status, "degraded", "a configured key is not shown as working");
    assert.match(byId(cs, "ai-anthropic").detail, /unverified/);
    assert.equal(byId(cs, "regulatory").status, "blocked");
    assert.equal(byId(cs, "owner-actions").status, "blocked");
    assert.match(byId(cs, "owner-actions").detail, /regulatory/);
    assert.match(byId(cs, "regulatory").detail, /ACTIONABLE_RECOMMENDATIONS/);
    assert.ok(!JSON.stringify(cs).includes("secret-value"), "no environment values are returned");

    // Record migrations, a current equity load, a one-session-late F&O load and AI usage.
    for (const m of MIGRATIONS) await sql`INSERT INTO schema_migrations (id, description, checksum) VALUES (${m.id}, ${m.description}, ${createHash("sha256").update(m.sql).digest("hex")})`;
    await sql`INSERT INTO eod_days (exchange, kind, d, status, rows, loaded_at) VALUES ('NSE', 'equity', '2026-11-30', 'ok', 10, ${now}), ('NSE', 'index', '2026-11-30', 'ok', 10, ${now}), ('NSE', 'fo', '2026-11-27', 'ok', 10, ${now})`;
    await sql`INSERT INTO ai_usage (at, provider, model, prompt_id, prompt_version, input_tokens, output_tokens, cost_usd, latency_ms, outcome, error)
      SELECT ${now}, 'anthropic', 'm', 'p', '1', 1, 1, 0.01, 1, CASE WHEN g <= 3 THEN 'invalid-output' ELSE 'ok' END, NULL FROM generate_series(1, 4) g`;
    cs = await runReadiness(sql, { env: { ...env, CRON_SECRET: "s" }, now });
    assert.equal(byId(cs, "migrations").status, "operational");
    assert.equal(byId(cs, "eod-equity").status, "operational");
    assert.equal(byId(cs, "eod-fo").status, "degraded", "one session behind");
    assert.equal(byId(cs, "cron-secret").status, "operational");
    assert.equal(byId(cs, "ai-health").status, "degraded", "3 of 4 outputs rejected");
    assert.match(byId(cs, "ai-health").detail, /invalid-output 3/);
    assert.equal(byId(cs, "ai-anthropic").status, "operational", "an accepted answer in 7 days");
    assert.equal(byId(cs, "ai-acceptance").status, "blocked", "4 attempts are too few to accept");
    assert.match(byId(cs, "ai-acceptance").detail, /4 paid attempts: 1 accepted, 3 rejected/);
    cs = await runReadiness(sql, { env: { ...env, CRON_SECRET: "s" }, now, aiAcceptanceMaxRecords: 3 });
    assert.equal(byId(cs, "ai-acceptance").status, "degraded", "a capped window is not judged");
    assert.match(byId(cs, "ai-acceptance").detail, /More than 3 AI usage records.*not judged/);

    // An applied migration edited in code is flagged.
    await sql`UPDATE schema_migrations SET checksum = 'x' WHERE id = ${MIGRATIONS[0].id}`;
    cs = await runReadiness(sql, { env, now });
    assert.equal(byId(cs, "migrations").status, "degraded");

    const s = summarise(cs);
    assert.equal(Object.values(s).reduce((a, b) => a + b, 0), cs.length);
    assert.equal(new Set(cs.map((c) => c.id)).size, cs.length, "check ids are unique");
  } finally {
    await sql.end();
  }
});
