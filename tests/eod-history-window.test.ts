import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BACKFILL_DAYS, OLD_DAYS_PER_RUN, RECENT_DAYS, planEodDays, recentWeekdays } from "../lib/eod-parse.ts";

test("history window: three years of weekdays, recent window first, older days bounded per run", () => {
  assert.equal(BACKFILL_DAYS, 1096, "three years of calendar days");
  const all = recentWeekdays("2026-12-28", BACKFILL_DAYS);
  assert.ok(all.length >= 780 && all.length <= 785, String(all.length));
  assert.equal(all[all.length - 1] >= "2023-12-28", true);

  // Fresh install: the whole recent window, then OLD_DAYS_PER_RUN of the older ones, newest first.
  const fresh = planEodDays(all, new Set());
  const recentCount = all.filter((d) => Date.parse("2026-12-28") - Date.parse(d) < RECENT_DAYS * 86_400_000).length;
  assert.equal(fresh.recentTodo.length, recentCount);
  assert.equal(fresh.todo.length, recentCount + OLD_DAYS_PER_RUN);
  assert.deepEqual(fresh.todo.slice(0, 2), ["2026-12-28", "2026-12-25"]);
  assert.equal(fresh.missing.length, all.length);

  // Today's site: the recent window loaded, the new session missing → it comes first, then older history.
  const done = new Set(all.slice(1, recentCount));
  const p = planEodDays(all, done);
  assert.equal(p.todo[0], "2026-12-28");
  assert.deepEqual(p.recentTodo, ["2026-12-28"]);
  assert.equal(p.todo.length, 1 + OLD_DAYS_PER_RUN);
  assert.ok(p.todo.slice(1).every((d) => d < all[recentCount - 1]), "the rest are older than the recent window");

  // Everything loaded: nothing to do.
  assert.deepEqual(planEodDays(all, new Set(all)).todo, []);
});

test("the snapshot and breadth wait only for the recent window, and backups take the newest day first", () => {
  const src = readFileSync("lib/eod.ts", "utf8");
  assert.match(src, /recentRemaining === 0 && stale/);
  assert.match(src, /recentRemaining === 0 && Date\.now\(\) - t0 < 220_000/);
  assert.doesNotMatch(src, /if \(remaining === 0/);
  assert.match(readFileSync("lib/backup/daily.ts", "utf8"), /ORDER BY e\.d DESC/);
});
