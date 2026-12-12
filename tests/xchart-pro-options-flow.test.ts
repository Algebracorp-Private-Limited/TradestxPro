import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describeFlow, flowChainFromAnalyze, flowTextIssues, moneynessOf, premiumFlow, OPTIONS_FLOW_VERSION, type FlowChain } from "../lib/xchart-pro/gamma/flow.ts";
import type { AnalyzeResponse } from "../lib/xchart-pro/gamma/exposure.ts";
import { TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

const leg = (volume: number | null, price: number | null, oi: number | null = 10000, oiChange: number | null = 0) => ({ volume, price, oi, oiChange });
const chain = (rows: FlowChain["rows"], spot = 100, source: FlowChain["source"] = "eod"): FlowChain => ({
  underlying: "TEST", expiry: "2026-12-31", spot, lotSize: 50, source, provider: "test", exchangeTime: 1_797_000_000, rows,
});

// Hand-checked chain: spot 100, strikes 95/100/105.
const C = chain([
  { strike: 95, ce: leg(1000, 6, 20000, 500), pe: leg(4000, 1, 5000, 3000) },   // put 95: volume 4000 ≥ 0.8 × OI
  { strike: 100, ce: leg(5000, 2.5, 30000, -1000), pe: leg(3000, 2, 20000, 0) },
  { strike: 105, ce: leg(8000, 0.5, 6000, 4000), pe: leg(200, null, 1000, null) }, // call 105: volume > OI; put 105: unpriced
]);

test("premium = volume × reference price per strike and side; totals, ratios and OI-change premium are exact", () => {
  const r = premiumFlow(C);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  const f = r.value;
  assert.equal(f.version, OPTIONS_FLOW_VERSION);
  assert.deepEqual(f.byStrike.map((x) => [x.strike, x.call.premium, x.put.premium]), [[95, 6000, 4000], [100, 12500, 6000], [105, 4000, 0]]);
  assert.equal(f.totals.callPremium, 22500);
  assert.equal(f.totals.putPremium, 10000);
  assert.equal(f.totals.premiumPcr, Math.round((10000 / 22500) * 100) / 100);
  assert.equal(f.totals.callVolume, 14000);
  assert.equal(f.totals.putVolume, 7200);
  assert.equal(f.totals.callOiChangePremium, 500 * 6 - 1000 * 2.5 + 4000 * 0.5);
  assert.equal(f.totals.putOiChangePremium, 3000 * 1);
  // Unpriced leg: volume counted, premium not; reported in coverage.
  assert.deepEqual(f.coverage, { legsWithVolume: 6, priced: 5, unpriced: 1, pricedVolumeShare: 21000 / 21200 });
  assert.equal(f.byStrike[2].put.oiChangePremium, null);
  // Largest legs by estimated premium.
  assert.deepEqual(f.top.map((t) => `${t.strike}${t.side}`), ["100call", "95call", "100put", "95put", "105call"]);
  assert.ok(Math.abs(f.top.reduce((a, t) => a + t.share, 0) - 1) < 1e-12);
});

test("moneyness split: band around spot is near the money; ITM/OTM flip between calls and puts", () => {
  assert.equal(moneynessOf("call", 95, 100, 1), "itm");
  assert.equal(moneynessOf("put", 95, 100, 1), "otm");
  assert.equal(moneynessOf("call", 100.9, 100, 1), "atm");
  assert.equal(moneynessOf("put", 105, 100, 1), "itm");
  const r = premiumFlow(C);
  if (r.status !== "ok") throw new Error(r.reason);
  const m = r.value.moneyness;
  assert.deepEqual([m.call.itm.premium, m.call.atm.premium, m.call.otm.premium], [6000, 12500, 4000]);
  assert.deepEqual([m.put.itm.premium, m.put.atm.premium, m.put.otm.premium], [0, 6000, 4000]);
  for (const k of ["call", "put"] as const) assert.ok(Math.abs(m[k].itm.share + m[k].atm.share + m[k].otm.share - 1) < 1e-12);
  // A wider band moves 95 and 105 into "near the money".
  const w = premiumFlow(C, { atmBandPct: 5 });
  if (w.status !== "ok") throw new Error(w.reason);
  assert.equal(w.value.moneyness.call.atm.share, 1);
});

test("volume-relative-to-OI screen: threshold and minimum volume share are applied as stated", () => {
  const r = premiumFlow(C);
  if (r.status !== "ok") throw new Error(r.reason);
  // Default ratio 1: only call 105 (8000 / 6000 = 1.33). Put 95 is 0.8×.
  assert.deepEqual(r.value.activity.map((a) => [a.strike, a.side, a.volOi]), [[105, "call", 1.33]]);
  const low = premiumFlow(C, { unusualRatio: 0.5 });
  if (low.status !== "ok") throw new Error(low.reason);
  assert.deepEqual(low.value.activity.map((a) => `${a.strike}${a.side}`), ["105call", "95put"]);
  // Put 105 trades 0.2× OI and is 3% of put volume: excluded by both rules at 0.5×; a 5% minimum share excludes it at ratio 0.1.
  const share = premiumFlow(C, { unusualRatio: 0.1, minVolumeShare: 0.05 });
  if (share.status !== "ok") throw new Error(share.reason);
  assert.ok(!share.value.activity.some((a) => a.strike === 105 && a.side === "put"));
});

test("refuses to estimate without the inputs; never invents volume or price", () => {
  assert.equal(premiumFlow(chain(C.rows, NaN)).status, "unavailable");
  const noVol = premiumFlow(chain(C.rows.map((r) => ({ strike: r.strike, ce: leg(0, 2), pe: leg(null, 2) }))));
  assert.equal(noVol.status, "unavailable");
  if (noVol.status === "unavailable") assert.match(noVol.reason, /no traded volume/);
  const noPx = premiumFlow(chain(C.rows.map((r) => ({ strike: r.strike, ce: leg(100, null), pe: leg(100, 0) }))));
  assert.equal(noPx.status, "unavailable");
  // Analyze-route mapping: volume, oiChange and mid carried through; missing fields stay null.
  const d: AnalyzeResponse = {
    source: "broker", provenance: { source: "Kite", exchangeTime: "2026-12-11T09:30:00Z" }, expiry: "2026-12-31", lotSize: 50,
    analytics: { underlying: "TEST", spot: 100, rows: [{ strike: 100, ce: { oi: 10, gamma: null, iv: null, volume: 5, oiChange: 2, mid: 3 }, pe: { oi: 4, gamma: null, iv: null } }] },
  };
  const fc = flowChainFromAnalyze(d);
  assert.deepEqual(fc.rows[0], { strike: 100, ce: { volume: 5, oiChange: 2, oi: 10, price: 3 }, pe: { volume: null, oiChange: null, oi: 4, price: null } });
  assert.equal(fc.exchangeTime, Date.parse("2026-12-11T09:30:00Z") / 1000);
  const live = premiumFlow(fc);
  if (live.status !== "ok") throw new Error(live.reason);
  assert.match(live.value.priceBasis, /current mid/);
});

test("wording: no participant, side or direction claims; UI and workspace wired; doc present", () => {
  const r = premiumFlow(C);
  if (r.status !== "ok") throw new Error(r.reason);
  assert.deepEqual(flowTextIssues(r.value.text), []);
  assert.deepEqual(flowTextIssues(describeFlow({ ...r.value, activity: [] })), []);
  assert.ok(flowTextIssues("smart money bought calls").length >= 2);
  const ui = readFileSync("components/chart/pro/use-chart-gex.tsx", "utf8");
  for (const s of ['aria-label="XGamma view"', 'data-testid="flow-panel"', "not the exchange&apos;s reported turnover", "premiumFlow(flowChainFromAnalyze(data))"]) assert.ok(ui.includes(s), s);
  // Flow UI wording carries none of the forbidden terms.
  const flowUi = ui.slice(ui.indexOf("function Flow("), ui.indexOf("/** Exposure at hypothetical"));
  assert.deepEqual(flowTextIssues(flowUi), []);
  const term = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  assert.match(term, /"options-flow": openFlow/);
  assert.ok(WORKSPACE_ACTIONS.includes("options-flow" as never));
  const item = TOP_MENUS.find((m) => m.id === "gamma")?.items.find((i) => i.id === "options-flow");
  assert.equal(item?.status, "active");
  assert.equal((item as { action?: string } | undefined)?.action, "options-flow");
  assert.ok(readFileSync("docs/project/XCHART_OPTIONS_FLOW.md", "utf8").includes(OPTIONS_FLOW_VERSION));
});
