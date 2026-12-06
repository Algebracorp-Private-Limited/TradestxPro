// 4.1A.5.3: scheduler authentication rules per route, duplicate-run guards and configured schedules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { cronAuth, cronDecision, type CronRoute } from "../lib/cron-auth.ts";

const ROOT = new URL("../", import.meta.url);
const req = (h?: string) => new Request("https://x/api/cron/x", { headers: h ? { authorization: h } : {} });
const S = "a-long-random-cron-secret-0123456789";

test("cron: authorised, unauthorised and malformed credentials", () => {
  assert.equal(cronAuth(req(`Bearer ${S}`), S), "ok");
  assert.equal(cronAuth(req(`Bearer ${S}x`), S), "unauthorized"); // longer
  assert.equal(cronAuth(req(`Bearer ${S.slice(1)}`), S), "unauthorized"); // shorter
  assert.equal(cronAuth(req(`bearer ${S}`), S), "unauthorized"); // scheme is exact
  assert.equal(cronAuth(req(S), S), "unauthorized"); // no scheme
  assert.equal(cronAuth(req(`Bearer  ${S}`), S), "unauthorized");
  assert.equal(cronAuth(req(), S), "unauthorized");
  // A rotated secret ("expired credential"): the old value is refused immediately.
  assert.equal(cronAuth(req(`Bearer ${S}`), "rotated-secret-value-9876543210"), "unauthorized");
});

test("cron: per-route rules with the secret configured", () => {
  for (const r of ["agent", "intelligence", "eod", "instruments"] as CronRoute[]) {
    assert.deepEqual(cronDecision(r, req(`Bearer ${S}`), S, true), { action: "run" }, r);
    const wrong = cronDecision(r, req("Bearer nope"), S, true);
    if (r === "instruments") assert.deepEqual(wrong, { action: "throttled" });
    else assert.deepEqual(wrong, { action: "reject", status: 401, message: "Unauthorized" }, r);
  }
});

test("cron: without a configured secret, spend-capable routes fail closed", () => {
  assert.equal(cronDecision("agent", req(), undefined, false).action, "reject");
  assert.equal((cronDecision("agent", req(), undefined, false) as { status: number }).status, 503);
  assert.equal(cronDecision("intelligence", req(), undefined, true).action, "reject"); // production
  assert.equal(cronDecision("intelligence", req(), undefined, false).action, "run"); // local development only
  assert.equal(cronDecision("eod", req(), undefined, true).action, "run"); // idempotent, DB-locked; readiness flags it
  assert.equal(cronDecision("instruments", req(), undefined, true).action, "throttled");
});

test("cron: repeated and duplicate runs are guarded by the routes themselves", () => {
  const src = (r: string) => readFileSync(new URL(`app/api/cron/${r}/route.ts`, ROOT), "utf8");
  assert.match(src("eod"), /r\.locked\) return fail\("An end-of-day load is already running\.", 409\)/);
  assert.match(src("instruments"), /status = 'running' AND started_at > now\(\) - interval '10 minutes'/);
  assert.match(src("instruments"), /already fresh\.", 429/);
  // Failures are logged server-side and reported with a non-2xx status.
  for (const r of ["eod", "instruments"]) {
    assert.match(src(r), /console\.error\(/);
    assert.match(src(r), /, 502\)/);
  }
});

test("cron: configured schedules match the routes that exist", () => {
  const v = JSON.parse(readFileSync(new URL("vercel.json", ROOT), "utf8")) as { crons: { path: string; schedule: string }[] };
  const routes = readdirSync(new URL("app/api/cron/", ROOT));
  assert.deepEqual(v.crons.map((c) => c.path).sort(), ["/api/cron/eod", "/api/cron/instruments"]);
  for (const c of v.crons) assert.ok(routes.includes(c.path.split("/").pop()!), c.path);
  // 03:15 UTC = 08:45 IST (instruments); 14:45 UTC = 20:15 IST (after NSE EOD files publish).
  assert.deepEqual(Object.fromEntries(v.crons.map((c) => [c.path, c.schedule])), { "/api/cron/instruments": "15 3 * * *", "/api/cron/eod": "45 14 * * *" });
  // agent and intelligence are implemented but NOT scheduled (Vercel plan runs daily crons only).
  assert.ok(routes.includes("agent") && routes.includes("intelligence"));
});
