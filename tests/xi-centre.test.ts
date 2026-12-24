import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { derive, type StoredEvent, type StoredRec } from "../lib/agent/archive/model.ts";
import { ASSET_TABS, directionOf, filterRows, HORIZONS, horizonOf, parseFilters, rowLinks, SECTIONS, summary, toRow } from "../lib/intelligence/xi/opportunity-centre.ts";

const rec = (o: Partial<StoredRec>): StoredRec => ({
  id: 1, userId: 1, parentId: null, researchDate: "2026-12-24", createdAt: "2026-12-24T04:00:00Z", agent: "options", source: "scan_signal", dedupeKey: "k",
  assetClass: "option", instrument: "OPT:NIFTY:2026-12-31:24000:CE", underlying: "NIFTY", strategy: "long_call", strategyVersion: "1", horizon: "intraday", action: "BUY",
  entry: 100, stopLoss: 80, targets: [140, 180], underlyingStop: null, conviction: 84, reason: "r", original: null, dataSnapshot: null, indicatorSnapshot: null, risk: null,
  chartSnapshot: null, marketDataAt: null, aiProvider: null, aiModel: null, mode: "research", ...o,
});
const ev = (o: Partial<StoredEvent>): StoredEvent => ({
  id: 1, recId: 1, version: 1, at: "2026-12-24T04:00:00Z", eventDate: "2026-12-24", kind: "ORIGINAL", prevLevels: null, newLevels: null, prevConviction: null, newConviction: null,
  reason: "", indicatorSnapshot: null, marketDataAt: null, aiProvider: null, aiModel: null, notification: null, execution: "none", positionRef: null, fills: null, outcome: null,
  correctsEventId: null, details: null, ...o,
});
const entry = (r: StoredRec, events: StoredEvent[]) => ({ rec: r, events, d: derive(r, events) });

test("the Centre has the programme's 18 sections, 7 asset tabs and 6 horizon filters", () => {
  assert.equal(SECTIONS.length, 18);
  assert.deepEqual(ASSET_TABS.map(([, l]) => l), ["All", "Equity", "Futures", "Options", "Commodity", "Forex", "Crypto"]);
  assert.deepEqual(HORIZONS.map(([, l]) => l), ["Investment", "Swing", "Positional", "Intraday", "Scalping", "Strategy"]);
  assert.deepEqual(parseFilters({ section: "bogus", asset: "crypto", horizon: "x" }), { section: "overview", asset: "crypto", horizon: null });
});

test("rows keep the original action and take the current action from later events or the monitor", () => {
  const r = rec({});
  const original = toRow(entry(r, [ev({})]), null, null);
  assert.equal(original.originalAction, "BUY");
  assert.equal(original.currentAction, "AWAITING ENTRY");
  assert.equal(original.rewardRisk, 2);
  assert.equal(original.code, "R20261224-1");
  const logged = [ev({}), ev({ version: 2, kind: "POSITION_LOGGED", positionRef: "options:7", execution: "owner_recorded" }), ev({ version: 3, kind: "TRAIL_SL", newLevels: { stopLoss: 100 } })];
  const mon = toRow(entry(r, logged), { action: "REVERSAL WARNING", severity: "L1", at: "2026-12-24T05:00:00Z", reasons: [] }, null);
  assert.equal(mon.originalAction, "BUY", "never overwritten");
  assert.equal(mon.currentAction, "REVERSAL WARNING");
  assert.equal(mon.stop, 100);
  assert.equal(mon.positionRef, "options:7");
  const closed = toRow(entry(r, [...logged, ev({ version: 4, kind: "POSITION_CLOSED", outcome: "profit", details: { exitPrice: 150 } })]), { action: "HOLD", severity: null, at: "2026-12-24T06:00:00Z", reasons: [] }, null);
  assert.equal(closed.currentAction, "CLOSED", "a closed recommendation ignores stale monitor state");
});

test("direction and horizon come from the recorded recommendation", () => {
  assert.equal(directionOf({ strategy: "long_put", action: "BUY" }), "bearish");
  assert.equal(directionOf({ strategy: "long_call", action: "BUY" }), "bullish");
  assert.equal(directionOf({ strategy: "iron_condor", action: "NEUTRAL" }), "neutral");
  assert.equal(horizonOf({ horizon: "12m", source: "scan_equity" }), "investment");
  assert.equal(horizonOf({ horizon: "3m", source: "scan_equity" }), "positional");
  assert.equal(horizonOf({ horizon: "intraday", source: "scan_strategy" }), "strategy");
});

test("filters and summary cards", () => {
  const rows = [
    toRow(entry(rec({ id: 1 }), [ev({})]), null, null),
    toRow(entry(rec({ id: 2, strategy: "long_put", researchDate: "2026-12-20" }), [ev({ recId: 2 }), ev({ recId: 2, version: 2, kind: "NOT_TRIGGERED" })]), null, null),
    toRow(entry(rec({ id: 3, assetClass: "equity", instrument: "NSE:INFY", underlying: "INFY", strategy: "equity_trend", horizon: "3m", agent: "equity", source: "scan_equity" }), [ev({ recId: 3 }), ev({ recId: 3, version: 2, kind: "POSITION_LOGGED", positionRef: "equity:4", execution: "owner_recorded" })]), { action: "EXIT", severity: "L3", at: "2026-12-24T07:00:00Z", reasons: [] }, null),
  ];
  const today = "2026-12-24";
  assert.deepEqual(filterRows(rows, { section: "today", asset: "all", horizon: null }, today).map((r) => r.id), [1, 3]);
  assert.deepEqual(filterRows(rows, { section: "overview", asset: "equity", horizon: null }, today).map((r) => r.id), [3]);
  assert.deepEqual(filterRows(rows, { section: "active", asset: "all", horizon: null }, today).map((r) => r.id), [3]);
  assert.deepEqual(filterRows(rows, { section: "upcoming", asset: "all", horizon: "intraday" }, today).map((r) => r.id), [1]);
  assert.deepEqual(filterRows(rows, { section: "live", asset: "all", horizon: null }, today).map((r) => r.id), [3]);
  const s = summary(rows, today);
  assert.deepEqual([s.new, s.bullish, s.bearish, s.awaiting, s.exit, s.invalidated, s.monitoring], [2, 2, 0, 1, 1, 1, 1]);
});

test("row actions link to existing pages only; the Centre is owner-only, independent of XChart, and the XChart toggle defaults OFF", () => {
  const r = toRow(entry(rec({}), [ev({})]), null, null);
  const links = rowLinks(r).map((l) => l.label);
  assert.deepEqual(links, ["Open Full Research", "Open in XChart", "Technical Reasoning", "Quantitative Analysis", "History", "Greeks / Payoff", "Add to Watchlist", "Track Position", "Paper Trading"]);
  for (const l of rowLinks(r)) {
    const path = l.href.split("?")[0];
    const page = path === "/charts" ? "app/(terminal)/charts/page.tsx" : `app/(terminal)${path}/page.tsx`;
    assert.ok(readFileSync(page, "utf8").length > 0, `${l.label} → ${page}`);
  }
  const page = readFileSync("app/(terminal)/agent/xintelligence/centre/page.tsx", "utf8");
  assert.match(page, /isAdmin\(user\)\) notFound\(\)/);
  assert.match(page, /XINTELLIGENCE — OPPORTUNITY CENTRE/);
  assert.doesNotMatch(page, /from "@\/components\/chart/);
  assert.match(readFileSync("components/agent/xchart-agent-toggle.tsx", "utf8"), /SHOW AGENT RECOMMENDATIONS ON XCHART/);
  assert.doesNotMatch(page, /placeOrder|executeOrder/);
});
