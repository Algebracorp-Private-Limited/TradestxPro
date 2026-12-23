import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { underlyingChartSymbol } from "../lib/options/chart-links.ts";
import {
  DEFAULT_OVERLAYS, OVERLAYS, OVERLAY_KEYS, barIndexFor, barStep, buildOverlays, lastBarEnd, sanitizeOverlayPrefs, sanitizeWorkspace, underlyingOfChart,
  type OverlayInput, type OverlayPosition, type OverlayPrefs,
} from "../lib/xchart-pro/xintel-overlays.ts";

const all = (v: boolean) => Object.fromEntries(OVERLAY_KEYS.map((k) => [k, v])) as OverlayPrefs;
const only = (...ks: (keyof OverlayPrefs)[]) => ({ ...DEFAULT_OVERLAYS, ...Object.fromEntries(ks.map((k) => [k, true])) }) as OverlayPrefs;
const pos = (o: Partial<OverlayPosition> = {}): OverlayPosition => ({
  id: 7, symbol: "NIFTY", expiry: "2026-12-31", strike: 26000, right: "CE", qty: 75, status: "OPEN",
  entryPrice: 120, entryTime: "2026-12-22T04:00:00Z", stopLoss: 100, initialSl: 90, target1: 150, target2: 180,
  underlyingStop: 25650, t1Hit: true, lastLtp: 135, exitPrice: null, exitTime: null,
  advice: { action: "TRAIL_SL", alerts: [{ level: "warn", code: "rev", message: "Spot is reversing below VWAP." }] }, ...o,
});
const contract = { kind: "contract", underlying: "NIFTY", expiry: "2026-12-31", strike: 26000, right: "CE" } as const;
const input = (o: Partial<OverlayInput> = {}): OverlayInput => ({ chart: contract, positions: [pos()], scan: null, fills: null, paperAvailable: false, ...o });

test("the 15 overlays from the programme exist and are all OFF by default", () => {
  assert.equal(OVERLAYS.length, 15);
  assert.deepEqual(OVERLAYS.map((o) => o.key), [...OVERLAY_KEYS]);
  assert.ok(Object.values(DEFAULT_OVERLAYS).every((v) => v === false));
  assert.deepEqual(sanitizeOverlayPrefs(undefined), DEFAULT_OVERLAYS);
  assert.deepEqual(sanitizeOverlayPrefs({ entries: "yes", stops: 1, targets: true, evil: true }), only("targets"));
});

test("a clean chart: with every overlay off nothing is built, whatever the agent holds", () => {
  const r = buildOverlays(DEFAULT_OVERLAYS, input({ scan: { at: 0, rows: [{ symbol: "NIFTY", style: "intraday", conviction: 90, ideas: { contract: {}, strategies: [] } }] } }));
  assert.deepEqual(r, { markers: [], levels: [], regions: [], notes: [], empty: [] });
});

test("contract chart: premium entry, stop, targets, trailing stop and P&L region come from the position", () => {
  const r = buildOverlays(all(true), input());
  assert.ok(r.markers.some((m) => m.overlay === "entries" && m.price === 120));
  assert.deepEqual(r.levels.filter((l) => l.overlay === "stops").map((l) => l.price), [100]);
  assert.deepEqual(r.levels.filter((l) => l.overlay === "targets").map((l) => l.price), [150, 180]);
  assert.ok(r.levels.some((l) => l.overlay === "trailing" && l.price === 100));
  assert.deepEqual(r.regions.map((g) => [g.low, g.high, g.color]), [[120, 135, "up"]]);
  assert.ok(r.notes.some((n) => n.overlay === "partials"));
  assert.ok(r.notes.some((n) => n.overlay === "reversals" && /VWAP/.test(n.text)));
  assert.ok(r.notes.some((n) => n.overlay === "followups" && /Trail the stop/.test(n.text)));
});

test("underlying chart: no premium levels are drawn on the index price scale", () => {
  const r = buildOverlays(all(true), input({ chart: { kind: "underlying", underlying: "NIFTY" } }));
  assert.deepEqual(r.levels.map((l) => [l.overlay, l.price]), [["stops", 25650]]);
  assert.equal(r.regions.length, 0);
  const entry = r.markers.find((m) => m.overlay === "entries")!;
  assert.equal(entry.price, null); // placed by the bar, never at the premium on the index scale
  assert.match(r.empty.find((e) => e.overlay === "targets")!.reason, /contract's own chart/);
});

test("another contract or instrument gets nothing from this position", () => {
  const r = buildOverlays(only("entries", "stops"), input({ chart: { ...contract, strike: 26100 } }));
  assert.equal(r.markers.length + r.levels.length, 0);
  assert.equal(buildOverlays(only("entries"), input({ chart: { kind: "other" } })).markers.length, 0);
});

test("archive overlays say they need XI.20 instead of inventing history", () => {
  const r = buildOverlays(only("historical", "history"), input());
  assert.deepEqual(r.empty.map((e) => e.overlay).sort(), ["historical", "history"]);
  assert.ok(r.empty.every((e) => /XI\.20/.test(e.reason)));
});

test("recommendations, reasoning and simulated fills are shown only from real records", () => {
  const scan = { at: Date.parse("2026-12-23T05:00:00Z"), rows: [
    { symbol: "NIFTY", style: "intraday", summary: "Bullish bias 74.", claude: "TAKE", conviction: 86, ideas: { contract: { strike: 26000 }, strategies: [] } },
    { symbol: "BANKNIFTY", style: "intraday", summary: "No edge.", claude: null, conviction: 0, ideas: null },
  ] };
  const r = buildOverlays(only("recommendations", "reasoning", "simulated"), input({ scan, fills: [{ side: "BUY", qty: 75, price: 118, d: "2026-12-22" }], paperAvailable: true }));
  assert.equal(r.notes.filter((n) => n.overlay === "recommendations").length, 1);
  assert.match(r.notes.find((n) => n.overlay === "reasoning")!.text, /Bullish bias 74\. Claude verdict: TAKE\./);
  assert.ok(!r.notes.some((n) => /No edge/.test(n.text)));
  assert.equal(r.markers.filter((m) => m.overlay === "simulated").length, 1);
  const noPaper = buildOverlays(only("simulated"), input({ paperAvailable: false }));
  assert.match(noPaper.empty[0].reason, /migration 007/);
});

test("workspace keys and chart symbols are parsed strictly", () => {
  assert.equal(sanitizeWorkspace("agent:NIFTY"), "agent:NIFTY");
  assert.equal(sanitizeWorkspace("../x"), "charts");
  assert.equal(sanitizeWorkspace(undefined), "charts");
  assert.equal(underlyingOfChart("NSEIDX:NIFTY 50", { "NIFTY 50": "NIFTY" }), "NIFTY");
  assert.equal(underlyingOfChart("NSE:reliance", {}), "RELIANCE");
  assert.equal(underlyingOfChart("NFO:12345", {}), null);
});

test("overlays are display only: agent research and monitoring never read them", () => {
  for (const f of ["lib/agent/service.ts", "app/api/cron/agent/route.ts", "lib/agent/scanplan.ts", "lib/agent/engine.ts"])
    assert.ok(!readFileSync(f, "utf8").includes("chartOverlays"), f);
  const api = readFileSync("app/api/agent/chart-overlays/route.ts", "utf8");
  assert.match(api, /adminHandler/);
  for (const forbidden of ["cronRun", "runMonitor", "runScan", "askClaude", "reviewContract", "@/lib/agent/service"]) assert.ok(!api.includes(forbidden), forbidden);
  assert.match(readFileSync("lib/agent/store.ts", "utf8"), /jsonb_build_object\('chartOverlays'/);
});

test("the chart terminal hides overlays in replay and shows the control only to the owner", () => {
  const t = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  assert.match(t, /replay \? null : xio\.layer/);
  assert.match(t, /\{xio\.available && \(/);
  const hook = readFileSync("components/chart/pro/xintel-overlays.tsx", "utf8");
  assert.match(hook, /setAvailable\(true\)/); // the control appears only after the owner-only API answered
});

test("overlay results are keyed to their instrument and refreshed while on", () => {
  const hook = readFileSync("components/chart/pro/xintel-overlays.tsx", "utf8");
  assert.match(hook, /const mine = got && got\.key === key \? got : null/);
  assert.match(hook, /mine\.stale \? \{ \.\.\.mine\.resp, result: null \}/); // failed refresh: no old results
  assert.match(hook, /const anyOn = mine \? anyOverlayOn\(mine\.resp\.prefs\)/); // ...but refresh keeps retrying
  assert.match(hook, /r\.status === 401 \|\| r\.status === 403 \|\| r\.status === 404\) \{ setAvailable\(false\)/);
  assert.match(hook, /\{!replay && o\.result &&/);
  assert.match(hook, /available && resp && anyOverlayOn\(resp\.prefs\) \? overlayLayer/);
  assert.match(hook, /setInterval\(.*OVERLAY_REFRESH_MS\)/s);
});

test("research chart links keep BSE indices on their canonical BSE chart", () => {
  assert.equal(underlyingChartSymbol("SENSEX"), "BSEIDX:SENSEX");
  assert.equal(underlyingChartSymbol("SENSEX", "BFO"), "BSEIDX:SENSEX");
  assert.equal(underlyingChartSymbol("NIFTY"), "NSEIDX:NIFTY 50");
  assert.equal(underlyingChartSymbol("RELIANCE"), "NSE:RELIANCE");
});

test("chart navigation keeps the workspace; replay withholds the panel notes", () => {
  const t = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  assert.match(t, /if \(params\.get\("ws"\)\) q\.set\("ws", overlayWs\)/);
  assert.match(t, /<XIntelOverlayPanel o=\{xio\} replay=\{Boolean\(replay\)\}/);
});

test("markers are placed only inside a loaded candle's interval", () => {
  const day = 86_400, d0 = Date.parse("2026-12-14T00:00:00Z") / 1000;
  const times = [d0, d0 + day, d0 + 2 * day, d0 + 3 * day, d0 + 4 * day]; // Mon..Fri
  assert.equal(barStep(times), day);
  const end = lastBarEnd(times, "1D");
  assert.equal(barIndexFor(times, d0 + 4 * day + 5 * 3600, end), 4); // Friday 05:00 UTC: Friday's bar
  assert.equal(barIndexFor(times, d0 + 5 * day + 3600, end), -1); // after the loaded data: not pinned to Friday
  assert.equal(barIndexFor(times, d0 - 1, end), -1);
  // Monthly candles stamped at their first session (IST midnight): a 31 Dec event belongs to the December candle.
  const ist = (d: string) => Date.parse(`${d}T00:00:00+05:30`) / 1000;
  const months = [ist("2026-09-01"), ist("2026-10-01"), ist("2026-11-02"), ist("2026-12-01")];
  const mEnd = lastBarEnd(months, "1M");
  assert.equal(mEnd, ist("2027-01-01"));
  assert.equal(barIndexFor(months, Date.parse("2026-12-31T09:00:00Z") / 1000, mEnd), 3);
  assert.equal(barIndexFor(months, ist("2027-01-01"), mEnd), -1);
  // Weekly: a Friday event is inside the week stamped on its Monday (or Tuesday after a holiday).
  const weeks = [ist("2026-12-07"), ist("2026-12-15")];
  assert.equal(lastBarEnd(weeks, "1W"), ist("2026-12-21"));
  assert.equal(barIndexFor(weeks, ist("2026-12-18") + 3600, lastBarEnd(weeks, "1W")), 1);
  assert.equal(barStep([d0, d0 + day, d0 + 4 * day, d0 + 5 * day]), day); // a weekend gap does not change the step
});

test("paper fills keep session precision: no invented time of day", () => {
  const r = buildOverlays(only("simulated"), input({ fills: [{ side: "BUY", qty: 1, price: 10, d: "2026-12-22" }], paperAvailable: true }));
  assert.equal(r.markers[0].sessionOnly, true);
  assert.equal(r.markers[0].t, Date.parse("2026-12-22T00:00:00Z") / 1000);
  assert.match(readFileSync("components/chart/pro/xintel-overlays.tsx", "utf8"), /if \(m\.sessionOnly && !daily\) continue/);
});

test("overlay preferences belong to the signed-in admin; records to the agent owner", () => {
  const api = readFileSync("app/api/agent/chart-overlays/route.ts", "utf8");
  assert.match(api, /saveChartOverlays\(user\.id, ws, prefs\)/);
  assert.match(api, /getSettings\(user\.id\)/);
  assert.match(api, /listPositionsForSymbol\(acct, chart\.underlying\)/);
  const store = readFileSync("lib/agent/store.ts", "utf8");
  assert.match(store, /symbol = \$2 AND status = 'OPEN' ORDER BY id DESC`/); // open positions are never capped
});
