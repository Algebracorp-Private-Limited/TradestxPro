// Observed NSE closures: data from the last session before a weekday with no NSE file is not stale.
import test from "node:test";
import assert from "node:assert/strict";
import { classifyFreshness, lastCompletedSession, setObservedClosures } from "../lib/intelligence/core/freshness.ts";

test("a weekday with no NSE file counts as closed: the previous session's file stays current", () => {
  const now = new Date("2026-12-25T18:00:00Z"); // Friday 25 Dec, 23:30 IST
  setObservedClosures([]);
  assert.equal(lastCompletedSession(now), "2026-12-25");
  assert.equal(classifyFreshness({ kind: "eod-file", exchangeTime: "2026-12-24", now }).freshness, "stale");
  setObservedClosures(["2026-12-25", "bad"]);
  assert.equal(lastCompletedSession(now), "2026-12-24");
  const f = classifyFreshness({ kind: "eod-file", exchangeTime: "2026-12-24", now });
  assert.equal(f.freshness, "eod");
  assert.ok(f.notes.some((n) => /no file for 2026-12-25/.test(n)));
  assert.equal(classifyFreshness({ kind: "eod-file", exchangeTime: "2026-12-23", now }).freshness, "stale", "older data is still stale");
  setObservedClosures([]);
});
