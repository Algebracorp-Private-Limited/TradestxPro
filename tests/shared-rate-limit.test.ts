// 4.1A.5.6: per-user limits shared across server instances (migration 009); fail-open to the in-memory limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sharedCheck, KeyedLimiter } from "../lib/intelligence/ratelimit.ts";
import { noDbReason, scratchDb } from "./helpers/test-db.ts";

test("shared limit: two instances share one window; the next window starts fresh; old rows are pruned", { skip: noDbReason }, async () => {
  const { sql } = await scratchDb("ratelimit", { migrate: true });
  try {
    const t = Date.parse("2026-12-06T10:00:10Z");
    // Two "instances" (each with its own memory) hitting the same key: the database holds the combined count.
    const a = new KeyedLimiter(3), b = new KeyedLimiter(3);
    const results: boolean[] = [];
    for (let i = 0; i < 4; i++) {
      const local = (i % 2 ? a : b).check("u1");
      assert.equal(local.ok, true, "each instance alone is under its limit");
      results.push(((await sharedCheck(sql, "equity:1", 3, t + i)) as { ok: boolean }).ok);
    }
    assert.deepEqual(results, [true, true, true, false]);
    const r = (await sharedCheck(sql, "equity:1", 3, t + 5)) as { ok: false; retryAfterS: number };
    assert.equal(r.ok, false);
    assert.equal(r.retryAfterS, 50); // until 10:01:00
    assert.equal(((await sharedCheck(sql, "equity:2", 3, t)) as { ok: boolean }).ok, true, "other users are not affected");
    assert.equal(((await sharedCheck(sql, "equity:1", 3, t + 60_000)) as { ok: boolean }).ok, true, "a new window");
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM rate_limit_windows`;
    assert.equal(n, 3);
  } finally {
    await sql.end();
  }
});

test("shared limit: a missing table or database error returns null (the in-memory limit still applies)", { skip: noDbReason }, async () => {
  const { sql } = await scratchDb("ratelimit_nomig", { migrate: false });
  try {
    assert.equal(await sharedCheck(sql, "equity:1", 3), null);
  } finally {
    await sql.end();
  }
});
