// MKT-01 Market Overview: widget registry, NSE session status, saved layouts, the shared F&O totals, and the wiring
// that keeps every widget on the same queries as its dedicated page. F&O rows below are SYNTHETIC (made-up counts).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_LAYOUT, OVERVIEW_WIDGETS, WIDGET_IDS, moveWidget, sanitizeLayout, sessionStatus,
} from "../lib/market/overview.ts";
import { foTotals, type FoActivityRow } from "../lib/market/fo-activity.ts";

test("every MKT-01 widget is in the registry once, and every widget without a source says why", () => {
  assert.deepEqual(OVERVIEW_WIDGETS.map((w) => w.id), [...WIDGET_IDS]);
  for (const need of ["indices", "session", "breadth", "sentiment", "sectors", "gainers", "losers", "active", "fno", "heatmap", "news", "announcements", "economic", "ai"])
    assert.ok(WIDGET_IDS.includes(need as never), `MKT-01 lists ${need}`);
  const unavailable = OVERVIEW_WIDGETS.filter((w) => w.unavailable).map((w) => w.id).sort();
  assert.deepEqual(unavailable, ["announcements", "economic", "news", "sentiment"], "only widgets with no configured source are unavailable");
  for (const w of OVERVIEW_WIDGETS) {
    assert.ok(w.purpose.length > 20 && w.source.length > 3, `${w.id} explains itself`);
    if (w.unavailable) assert.match(w.unavailable, /MKT-\d\d/, `${w.id} names the work package that adds it`);
  }
  const ai = OVERVIEW_WIDGETS.find((w) => w.id === "ai")!;
  assert.match(ai.purpose, /not a probability of profit/i);
  assert.doesNotMatch(OVERVIEW_WIDGETS.find((w) => w.id === "sentiment")!.unavailable!, /\d+%/, "no made-up score");
});

test("saved layouts: unknown and repeated ids dropped, new widgets appended, nothing can be lost", () => {
  assert.deepEqual(sanitizeLayout(null), DEFAULT_LAYOUT);
  assert.deepEqual(sanitizeLayout("junk"), DEFAULT_LAYOUT);
  const l = sanitizeLayout({ order: ["fno", "fno", "bogus", "indices"], hidden: ["news", "nope", "news"] });
  assert.deepEqual(l.order.slice(0, 2), ["fno", "indices"]);
  assert.equal(l.order.length, WIDGET_IDS.length);
  assert.deepEqual([...l.order].sort(), [...WIDGET_IDS].sort());
  assert.deepEqual(l.hidden, ["news"]);
});

test("moving a widget swaps it with its neighbour and stops at either end", () => {
  const m = moveWidget(DEFAULT_LAYOUT, "session", -1);
  assert.deepEqual(m.order.slice(0, 2), ["session", "indices"]);
  assert.equal(moveWidget(DEFAULT_LAYOUT, "indices", -1), DEFAULT_LAYOUT);
  assert.equal(moveWidget(DEFAULT_LAYOUT, "ai", 1), DEFAULT_LAYOUT);
  assert.equal(DEFAULT_LAYOUT.order[0], "indices", "the default is not mutated");
});

test("session status follows NSE timings in IST and flags unverified holidays", () => {
  const at = (iso: string) => sessionStatus(new Date(iso));
  // 2026-12-21 is a Monday. IST = UTC + 05:30.
  assert.equal(at("2026-12-21T03:35:00Z").state, "pre");          // 09:05 IST
  const open = at("2026-12-21T04:00:00Z");                        // 09:30 IST
  assert.equal(open.state, "regular");
  assert.equal(open.label, "Market open");
  assert.equal(open.localTime, "09:30 IST");
  assert.equal(open.nextOpen, null);
  assert.equal(at("2026-12-21T10:05:00Z").state, "closed");       // 15:35 IST, between close and closing session
  assert.equal(at("2026-12-21T10:15:00Z").state, "post");         // 15:45 IST
  const sat = at("2026-12-19T06:00:00Z");                          // Saturday
  assert.equal(sat.state, "closed");
  assert.equal(sat.day, "non-trading");
  assert.equal(sat.nextOpen, "2026-12-21T03:45:00.000Z", "next open is Monday 09:15 IST");
  assert.equal(open.day, "unknown", "no holiday calendar is bundled, so a weekday is unverified");
});

test("F&O totals: contracts per segment and put-call ratio by open interest, options only", () => {
  const r = (underlying: string, inst: string, c: number, ce: number, pe: number, ceOi: number, peOi: number): FoActivityRow =>
    ({ underlying, inst, contracts: String(c), ce_contracts: ce, pe_contracts: pe, ce_oi_qty: String(ceOi), pe_oi_qty: peOi, premium_turnover: c * 10 });
  const t = foTotals([
    r("SYNTHA", "IDO", 100, 60, 40, 1000, 1500), r("SYNTHB", "IDO", 50, 20, 30, 1000, 500),
    r("SYNTHC", "STO", 10, 5, 5, 0, 300), r("SYNTHA", "IDF", 7, 0, 0, 0, 0),
  ]);
  assert.deepEqual(t.IDO, { contracts: 150, ce: 80, pe: 70, premium: 1500, pcrOi: 1 });
  assert.equal(t.STO.pcrOi, null, "no call open interest: no ratio");
  assert.equal(t.IDF.pcrOi, null, "futures have no put-call ratio");
  assert.equal(t.IDF.contracts, 7);
  assert.deepEqual(foTotals([]), {});
});

test("the overview reuses the shared queries, and the options route uses the same F&O totals", () => {
  const svc = readFileSync("lib/market/service.ts", "utf8");
  const fn = svc.slice(svc.indexOf("export async function runOverview"));
  for (const call of ["runTickers(", "breadthSnapshot(", "queryEquities(", "foTotals(", "sessionStatus("]) assert.ok(fn.includes(call), `overview uses ${call}`);
  const route = readFileSync("app/api/options/activity/route.ts", "utf8");
  assert.match(route, /foTotals\(rows\)/);
  assert.doesNotMatch(route, /pcrOi = ce \?/, "no second copy of the put-call ratio");
  const page = readFileSync("app/(terminal)/markets/page.tsx", "utf8");
  assert.match(page, /<MarketOverviewDashboard \/>/);
  const ui = readFileSync("components/market/market-overview-dashboard.tsx", "utf8");
  assert.match(ui, /fetch\("\/api\/markets\/dashboard"\)/);
  assert.match(ui, /try \{ localStorage\.setItem/, "layout storage is guarded");
  assert.match(readFileSync("app/api/markets/dashboard/route.ts", "utf8"), /userHandler/, "signed-in users only");
});

test("time-sensitive widgets refresh: data every minute, the session clock locally", () => {
  const ui = readFileSync("components/market/market-overview-dashboard.tsx", "utf8");
  assert.match(ui, /const REFRESH_MS = 60_000/);
  assert.match(ui, /setInterval\(load, REFRESH_MS\)/, "broker quotes and session figures are re-fetched");
  assert.match(ui, /session: sessionStatus\(now\)/, "the session label follows the clock between fetches");
  assert.match(ui, /clearInterval\(data\); clearInterval\(clock\)/, "timers stop on unmount");
});

test("most active falls back to volume when the session has no turnover, not only when the table is missing", () => {
  const svc = readFileSync("lib/market/service.ts", "utf8");
  const fn = svc.slice(svc.indexOf("export async function runOverview"));
  assert.match(fn, /turnoverTop && turnoverTop\.total > 0 \? "turnover" : "volume"/);
  assert.match(fn, /a\.stats \? top\("turnover"\) : Promise\.resolve\(null\)/);
});

test("F&O build-up is shown only when the futures, F&O activity and equity sessions are the same day", () => {
  const svc = readFileSync("lib/market/service.ts", "utf8");
  const fn = svc.slice(svc.indexOf("export async function runOverview"));
  assert.match(fn, /SELECT max\(d\) AS d FROM fo_futures/);
  assert.match(fn, /futDate === snap\.asOf && foDate === snap\.asOf/);
  assert.match(fn, /are not the same session yet/, "a mismatch is explained, never shown as zero counts");
});
