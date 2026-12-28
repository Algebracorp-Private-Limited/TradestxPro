import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clampSession, lastCompletedSession, setObservedClosures } from "../lib/intelligence/core/freshness.ts";
import { decide, type MonitorInput } from "../lib/intelligence/xi/monitor-decision.ts";
import { chooseFrames, PROFILES } from "../lib/intelligence/xi/mtf.ts";
import { ADMIN_MAX_PICK, mapLimit, NOT_REACHED, parsePicked } from "../lib/intelligence/xi/multi.ts";
import { evidenceOf } from "../lib/intelligence/xi/opportunity-centre.ts";
import { tradingOpportunity } from "../lib/intelligence/xi/equity-research.ts";
import { outcome, type Candidate } from "../lib/intelligence/xi/discovery.ts";
import type { EquitySetup } from "../lib/intelligence/equity/setup.ts";
import type { TechnicalBrief } from "../lib/intelligence/xi/mtf-research.ts";

const base: MonitorInput = {
  state: "WATCHING", side: "LONG", entry: 100, stop: 95, targets: [110, 120], t1Hit: false,
  price: { value: 102, at: "2026-12-23T18:30:00.000Z", completed: true }, dataAgeSeconds: 4.5 * 86_400, maxAgeSeconds: 4 * 86_400,
  evidence: [], risk: { exposureBreach: null, lossLimitBreach: null }, events: [], qualifiedSetup: false,
};

test("a daily recommendation is current while its bar is from the last completed session, however old in hours", () => {
  // Monday 28 Dec 00:10 IST: the Thursday 24 Dec bar (Friday 25 Dec was a holiday) is 4.5 days old but still current.
  const cur = decide({ ...base, session: { bar: "2026-12-24", required: "2026-12-24" } });
  assert.notEqual(cur.action, "DATA INTERRUPTED");
  // Without the session the 4-day age rule still interrupts (intraday and crypto items keep it).
  assert.equal(decide(base).action, "DATA INTERRUPTED");
  // A bar older than the last completed session interrupts, and says which session is missing.
  const old = decide({ ...base, session: { bar: "2026-12-23", required: "2026-12-24" } });
  assert.equal(old.action, "DATA INTERRUPTED");
  assert.match(old.reasons[0], /2026-12-23.*2026-12-24/);
});

test("a broker weekly bar whose week ends on a holiday is dated the last real session, not the holiday", () => {
  setObservedClosures(["2026-12-25"]);
  try {
    const now = new Date("2026-12-27T18:40:00Z"); // Monday 28 Dec 00:10 IST
    assert.equal(lastCompletedSession(now), "2026-12-24");
    assert.equal(clampSession("2026-12-25", now), "2026-12-24", "Friday 25 Dec (holiday) would read as a future session");
    assert.equal(clampSession("2026-12-24", now), "2026-12-24");
    assert.equal(clampSession("2026-12-18", now), "2026-12-18", "older sessions are left alone (they are stale, not future)");
  } finally { setObservedClosures([]); }
  const src = readFileSync("lib/intelligence/xi/sources.ts", "utf8");
  assert.match(src, /clampSession\(sessionDate\(lastClose\), now\)/, "broker daily/weekly frames use the clamp");
  const mon = readFileSync("lib/intelligence/xi/monitor-server.ts", "utf8");
  assert.match(mon, /required: lastCompletedSession\(now\)/, "the monitor judges daily recommendations by session");
});

test("the owner chooses the timeframes; they must run finer to coarser", () => {
  const def = chooseFrames("swing", {});
  assert.ok(!("error" in def) && def.profile === PROFILES.swing && !def.custom);
  const c = chooseFrames("swing", { exec: "1h", confirm: "1D", higher: "1W" });
  assert.ok(!("error" in c));
  if (!("error" in c)) {
    assert.deepEqual(c.profile.frames.map((f) => `${f.role}:${f.tf}`), ["execution:1h", "confirmation:1D", "higher:1W"]);
    assert.match(c.profile.note, /1h → 1D → 1W/);
    assert.match(c.profile.note, /broker/, "an intraday frame says it needs a broker");
  }
  const none = chooseFrames("swing", { confirm: "none" });
  assert.ok(!("error" in none) && none.profile.frames.length === 2);
  const bad = chooseFrames("swing", { exec: "1W", higher: "1D" });
  assert.ok("error" in bad && /finer to coarser/.test(bad.error));
  assert.ok(!("error" in chooseFrames("swing", { exec: "nonsense" })), "an unknown frame keeps the horizon's");
});

test("the instrument cap is the whole of NIFTY 500, bounded by a time budget that names what it did not reach", async () => {
  const many = Array.from({ length: 520 }, (_, i) => `S${i}`).join(",");
  assert.equal(parsePicked(many, ADMIN_MAX_PICK).length, 500);
  assert.equal(parsePicked(many).length, 10, "the default for other callers is unchanged");
  const out = await mapLimit([1, 2, 3, 4, 5], 1, async (x) => { await new Promise((r) => setTimeout(r, 30)); return x; }, 45);
  assert.ok(out.filter((r) => r.ok).length >= 1);
  assert.ok(out.some((r) => !r.ok && r.error === NOT_REACHED), "items after the budget are reported, not dropped");
  assert.equal(out.length, 5);
  for (const p of ["equity", "futures", "options", "technical", "fundamentals"]) {
    const s = readFileSync(`app/(terminal)/agent/xintelligence/${p}/page.tsx`, "utf8");
    assert.match(s, /parsePicked\(sp\.symbol, ADMIN_MAX_PICK\)/, p);
    assert.match(s, /PAGE_BUDGET_MS\)/, p);
    assert.match(s, /if \(!isAdmin\(user\)\) notFound\(\)/, `${p} stays admin-only`);
  }
});

test("evidence counts come from the stored record and are not a probability", () => {
  assert.deepEqual(evidenceOf({ supporting: ["a", "b"], contradicting: ["c"] }), { for: 2, against: 1 });
  assert.equal(evidenceOf({}), null);
  assert.equal(evidenceOf(null), null);
});

const plan = (over: Partial<EquitySetup> = {}): EquitySetup => ({
  symbol: "TESTCO", name: "Test Co", sector: null, horizon: "swing", status: "WAIT FOR CONFIRMATION", direction: "long", setup: "Breakout", price: 98, asOf: null, freshness: "eod",
  entry: { low: 100, high: 101 }, confirmation: "Daily close above 100 on 1.5× volume", stop: 95, targets: [{ price: 108, label: "Target 1 (1.5R)" }], trailing: "trail", invalidation: "Close below 97",
  timeExit: null, riskPerShare: 5.5, rewardPerShare: 7.5, rewardRisk: 1.4, sizing: null,
  costs: null, liquidity: { medianTradedValue: 1e9, ok: true }, volatility: { atrPct: 2, realisedVol: 20 }, regime: null, score: null, evidenceQuality: "medium", evidence: [], reasonsToAvoid: [], missing: [], ...over,
} as unknown as EquitySetup);
const brief = (status: "qualified" | "not-qualified", direction: "bullish" | "bearish" | null, unmet: string[] = []): TechnicalBrief => ({
  qualification: { status, direction, summary: `${status} ${direction ?? ""}`.trim(), unmet, evaluated: 5, supporting: [], opposing: [] },
  votes: [], frames: [{ tf: "1D", role: "execution" }, { tf: "1W", role: "confirmation" }], provenance: [],
} as unknown as TechnicalBrief);

test("an equity setup awaiting confirmation lists exactly what it waits for; a bearish read says bearish", () => {
  const w = tradingOpportunity("swing", plan(), brief("not-qualified", null, ["Only 2 of 5 evidence groups agree (needs 3)."]), null);
  assert.equal(w.status, "watch");
  assert.equal(w.lean, "bullish");
  assert.equal(w.pending.length, 3);
  assert.match(w.pending[0], /₹98.*₹100–₹101/, "price vs the entry zone");
  assert.match(w.pending[1], /Daily close above 100/, "the entry trigger");
  assert.match(w.pending[2], /1D \/ 1W.*2 of 5/, "the multi-timeframe condition and its frames");
  assert.match(w.outcome, /^Bullish setup \(Breakout\), not yet confirmed\. Waiting for: /);
  const b = tradingOpportunity("swing", plan(), brief("qualified", "bearish"), null);
  assert.equal(b.lean, "bearish");
  assert.match(b.outcome, /^Bearish: /);
  assert.deepEqual(b.pending, []);
  const q = tradingOpportunity("swing", plan({ status: "ENTER IF CONFIRMED" }), brief("qualified", "bullish"), null);
  assert.match(q.outcome, /^Bullish: Breakout qualified/);
});

test("futures and options lead with the price/OI positioning, never a bare 'watch'", () => {
  const fut = readFileSync("lib/intelligence/xi/futures-research.ts", "utf8");
  assert.match(fut, /positioning: pos \?\? null, outcome, pending/);
  const opt = readFileSync("lib/intelligence/xi/options-research.ts", "utf8");
  assert.match(opt, /Underlying futures: \$\{fPos\.label\}/);
  assert.match(opt, /recommendationOut\.outcome = redactAll\(\[recommendationOut\.outcome\]\)\[0\]/, "levels in the verdict are redacted like the rest");
  for (const p of ["equity", "futures", "options"]) {
    const s = readFileSync(`app/(terminal)/agent/xintelligence/${p}/page.tsx`, "utf8");
    assert.doesNotMatch(s, /label: "Watch"/, p);
  }
  const c = { blocking: [], status: "watch", unmet: ["x"], verdict: "Short buildup (price down 1.20%, OI up 9,000). Short setup, not yet confirmed. Waiting for: y." } as unknown as Candidate;
  assert.match(outcome(c).reason, /^Short buildup/, "autonomous research shows the verdict as the reason");
});

test("chat and centre tables carry the price, the evidence, the full explanation and the chart", () => {
  const chat = readFileSync("lib/intelligence/xi/chat-server.ts", "utf8");
  assert.match(chat, /"Price", "Entry", "SL", "T1", "T2", "Conviction \/ evidence", "Explanation", "Chart"/);
  const centre = readFileSync("app/(terminal)/agent/xintelligence/centre/page.tsx", "utf8");
  assert.match(centre, /toRow\(e, decisionFor\(ref, e\.rec\.id\), priceFor\(e\.rec\)\)/);
  assert.match(centre, /<RefreshMonitor \/>/);
  const route = readFileSync("app/api/agent/xintelligence/monitor/refresh/route.ts", "utf8");
  assert.match(route, /adminHandler/);
  assert.doesNotMatch(route, /placeOrder|\/orders/i);
});

test("the platform owner is never locked out of the suite's own workspaces; nobody else gains access", async () => {
  const { suiteAccess, engineLocks } = await import("../lib/xchart-suite/access.ts");
  const now = new Date("2026-12-28T06:00:00Z");
  const expired = { plan: "trial", trialEndsAt: new Date("2026-12-01T00:00:00Z") };
  assert.equal(suiteAccess("xscript", expired, now).allowed, false, "an expired trial is still locked");
  assert.equal(suiteAccess("xscript", { ...expired, owner: false }, now).allowed, false, "an administrator who is not the owner is still locked");
  const o = suiteAccess("xscript", { ...expired, owner: true }, now);
  assert.equal(o.allowed, true);
  assert.match(o.basis, /Platform owner access/, "the bypass is shown, not silent");
  assert.deepEqual(engineLocks({ plan: "essential", trialEndsAt: null, owner: true }, now), {});
  assert.ok(Object.keys(engineLocks({ plan: "essential", trialEndsAt: null }, now)).length > 0);
  const helper = readFileSync("lib/agent/owner-account.ts", "utf8");
  assert.match(helper, /ownerUserId\(\)/, "owner = the configured owner account, not any admin");
  assert.match(helper, /o\.id === user\.id/);
  for (const f of ["components/chart/suite/workspace-page.tsx", "app/(terminal)/charts/page.tsx"]) assert.match(readFileSync(f, "utf8"), /owner: await isPlatformOwner\(user\)/, f);
  assert.doesNotMatch(readFileSync("lib/xchart-suite/access.ts", "utf8"), /UPDATE|INSERT/, "no plan or subscription is changed");
});

test("current price falls back to the last stored close for stocks only; options and futures stay empty", async () => {
  const { lastEodCloses } = await import("../lib/intelligence/market-data/data.ts");
  const calls: string[][] = [];
  // A stand-in for the postgres client: tagged-template calls return the rows, sql(list) records the list.
  const wrapped = ((first: unknown) => {
    if (Array.isArray(first) && "raw" in first) return Promise.resolve([{ series: "NSE:TCS", c: "3500.5" }]);
    calls.push(first as string[]);
    return first;
  }) as unknown as Parameters<typeof lastEodCloses>[0];
  const m = await lastEodCloses(wrapped, ["TCS", "TCS", ""]);
  assert.equal(m.get("TCS"), 3500.5);
  assert.deepEqual(calls[0], ["NSE:TCS"], "deduplicated, blank dropped");
  assert.equal((await lastEodCloses(wrapped, [])).size, 0);
  for (const f of ["app/(terminal)/agent/xintelligence/centre/page.tsx", "lib/intelligence/xi/chat-server.ts"]) {
    const s = readFileSync(f, "utf8");
    assert.match(s, /lastEodCloses\(/, f);
    assert.match(s, /assetClass === "equity" \? lastClose\.get\(/, `${f}: only stocks take the stored close`);
  }
});
