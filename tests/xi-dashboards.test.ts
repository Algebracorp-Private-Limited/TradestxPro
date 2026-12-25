import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENT_LANES, exactChart, parseInstrument, underlyingChart, watchSummary } from "../lib/intelligence/xi/agent-dashboard.ts";
import { asReplay, LANE_IDS, LANES, REPLAY_LABEL, REPLAYABLE_LANES, replayRefusal, toRecommendation, type Candidate } from "../lib/intelligence/xi/discovery.ts";

const src = (p: string) => readFileSync(p, "utf8");

test("dashboards: every lane belongs to exactly one agent dashboard", () => {
  const all = Object.values(AGENT_LANES).flat();
  assert.deepEqual([...all].sort(), [...LANE_IDS].sort());
  assert.equal(new Set(all).size, all.length);
});

test("instrument ids: stocks, futures, options, crypto, and venues without a source", () => {
  assert.deepEqual(parseInstrument("NSE:RELIANCE"), { kind: "stock", symbol: "RELIANCE" });
  assert.deepEqual(parseInstrument("NFO:FUT:NIFTY:2026-12-29"), { kind: "future", exchange: "NFO", underlying: "NIFTY", expiry: "2026-12-29" });
  assert.deepEqual(parseInstrument("NFO:OPT:BANKNIFTY:2026-12-30:52000:PE"), { kind: "option", exchange: "NFO", underlying: "BANKNIFTY", expiry: "2026-12-30", strike: 52000, right: "PE" });
  assert.deepEqual(parseInstrument("DELTA:DELTA:PERP:BTCUSD"), { kind: "crypto", symbol: "BTCUSD" });
  assert.equal(parseInstrument("MCX:GOLD").kind, "unsupported");
});

test("exact charts: an option opens its own premium chart; without a token there is no chart, never the underlying's", () => {
  const opt = exactChart("NFO:OPT:NIFTY:2026-12-29:26000:CE", "intraday", "35028");
  assert.equal(opt.symbol, "NFO:35028");
  assert.match(opt.href!, /symbol=NFO%3A35028/);
  assert.match(opt.label, /NIFTY 2026-12-29 26000 CE premium chart/);
  const none = exactChart("NFO:OPT:NIFTY:2026-12-29:26000:CE", "intraday", null);
  assert.equal(none.href, null);
  assert.match(none.note!, /underlying's chart is not shown in its place/);
  assert.equal(exactChart("NFO:OPT:NIFTY:2026-12-29:26000:CE", "intraday", "bad token!").href, null, "only contract-master tokens are used");
  const fut = exactChart("NFO:FUT:NIFTY:2026-12-29", "swing", "67120");
  assert.equal(fut.symbol, "NFO:67120");
  assert.equal(exactChart("NSE:ACE", "swing", null).symbol, "NSE:ACE");
  assert.equal(exactChart("DELTA:DELTA:PERP:BTCUSD", "swing", null).symbol, "DELTA:BTCUSD");
  const mcx = exactChart("MCX:GOLD", "swing", null);
  assert.equal(mcx.href, null);
  assert.match(mcx.note!, /No MCX data source/);
  assert.match(underlyingChart("NIFTY", "option", "intraday")!, /NSEIDX%3ANIFTY/, "the underlying is offered separately");
});

test("market watch: counts and candidates by outcome", () => {
  const w = watchSummary([
    { lane: "equity", instrument: "A", status: "qualified", reason: "ok", scannedAt: null, recId: 1 },
    { lane: "equity", instrument: "B", status: "rejected", reason: "range-bound", scannedAt: null, recId: null },
    { lane: "equity", instrument: "C", status: "watch", reason: "wait", scannedAt: null, recId: null },
    { lane: "equity", instrument: "D", status: "queued", reason: null, scannedAt: null, recId: null },
  ]);
  assert.deepEqual(w.counts, { qualified: 1, rejected: 1, watch: 1, queued: 1 });
  assert.equal(w.rejected[0].reason, "range-bound");
  assert.equal(w.queued, 1);
});

const cand: Candidate = {
  lane: "equity", instrument: "NSE:ACE", underlying: "ACE", horizon: "swing", side: "LONG", action: "BUY", status: "qualified", price: 1370, priceAt: "2026-12-18T10:00:00Z",
  entry: 1374.14, entryZone: { low: 1368, high: 1380 }, entryTrigger: "close above", stop: 1318.85, invalidation: "close below", targets: [{ label: "T1", price: 1457.08 }],
  exits: null, rewardRisk: 1.6, sizing: null, contract: null, option: null, investment: null, thesis: "Breakout", supporting: [], contradicting: [], unmet: [], blocking: [], chart: null, strategy: "technical",
} as unknown as Candidate;

test("historical replay: test environments only, never before the newest session's close, labelled and kept apart", () => {
  assert.match(replayRefusal(new Date("2026-12-19T00:00:00Z"), "2026-12-18", {})!, /labelled test environment/);
  const env = { XI_REPLAY_ENV: "1" };
  assert.match(replayRefusal(new Date("2026-12-17T12:00:00Z"), "2026-12-18", env)!, /would see the future/);
  assert.match(replayRefusal(new Date("2026-12-18T09:00:00Z"), "2026-12-18", env)!, /would see the future/, "before the close the closing bar is the future");
  assert.equal(replayRefusal(new Date("2026-12-18T15:30:00Z"), "2026-12-18", env), null);
  assert.match(replayRefusal(new Date("x"), "2026-12-18", env)!, /ISO timestamp/);
  assert.ok(!REPLAYABLE_LANES.includes("crypto"), "crypto prices are live-only");
  const live = toRecommendation(cand, cand.priceAt);
  const r = asReplay(live, new Date("2026-12-18T15:30:00Z"));
  assert.equal(r.dedupeKey, `replay|${live.dedupeKey}`, "never collides with a live record");
  assert.match(r.reason, /^\[REPLAY\]/);
  assert.equal((r.original as { replay: { label: string } }).replay.label, REPLAY_LABEL);
  assert.equal(r.entry, live.entry, "levels are the engine's, unchanged");
  const route = src("app/api/agent/xintelligence/discovery/route.ts");
  assert.match(route, /replayRefusal\(at, d, process\.env\)/);
  assert.match(route, /role: "replay"/);
  assert.match(src("lib/intelligence/xi/discovery-server.ts"), /o\.role === "replay" \? asReplay\(base, now\) : base/);
});

test("monitor: a discovery record waits for its first evidence instead of recording a data gap", () => {
  assert.match(src("lib/intelligence/xi/monitor-server.ts"), /if \(it\.recId && !s\.evidence\[it\.evidenceKey\]\) continue;/);
});

test("equity universe: every NIFTY index member (NIFTY Total Market), NIFTY 500 as the fallback", () => {
  const s = src("lib/intelligence/xi/discovery-server.ts");
  assert.match(s, /getConstituents\("NIFTY TOTAL MARKET"\)/);
  assert.match(s, /getConstituents\("NIFTY 500"\)/);
  assert.match(LANES.equity.universe, /Total Market/);
});

test("every private agent page shows its autonomous dashboard", () => {
  for (const a of Object.keys(AGENT_LANES)) {
    const p = src(`app/(terminal)/agent/xintelligence/${a}/page.tsx`);
    assert.match(p, new RegExp(`<AgentDiscoveryPanel agent="${a}" />`), a);
  }
  const panel = src("components/agent/agent-discovery-panel.tsx");
  for (const s of ["Universe", "Market watch", "Entry", "Stop-loss", "Targets", "Exits", "Monitoring", "History", "REPLAY"]) assert.match(panel, new RegExp(s), s);
  assert.match(src("lib/intelligence/xi/agent-dashboard-server.ts"), /^import "server-only";/);
});

test("final report: XAUTO.01–25 and the 15 acceptance items are recorded", () => {
  const d = src("docs/project/XI_25A_PRODUCTION_ACTIVATION.md");
  for (let i = 1; i <= 25; i++) assert.match(d, new RegExp(`XAUTO\\.${String(i).padStart(2, "0")}\\b`), `XAUTO.${i}`);
  for (let i = 1; i <= 15; i++) assert.match(d, new RegExp(`^\\| A10\\.${String(i).padStart(2, "0")} `, "m"), `A10.${i}`);
  assert.match(d, /## Final report/);
});
