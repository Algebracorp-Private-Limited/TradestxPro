import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { contractSymbol, failedRow, indexOfSymbol, indexSymbol, indexUnderlying, runLimited, scanRow, stockSymbol, MAX_SCAN, SCAN_CONCURRENCY } from "../lib/xchart-suite/scan.ts";
import { MODULE_ENGINES } from "../lib/xchart-suite/engines/index.ts";

const ws = readFileSync(new URL("../components/chart/suite/workspace.tsx", import.meta.url), "utf8");
const scan = readFileSync(new URL("../components/chart/suite/index-scan.tsx", import.meta.url), "utf8");
const bar = readFileSync(new URL("../components/chart/suite/instrument-bar.tsx", import.meta.url), "utf8");

test("chart symbols for an index, its stocks and its option contracts", () => {
  assert.equal(indexSymbol("NIFTY 50"), "NSEIDX:NIFTY 50");
  assert.equal(stockSymbol("reliance"), "NSE:RELIANCE");
  assert.equal(contractSymbol("NFO", "63781"), "NFO:63781");
  assert.equal(indexOfSymbol("NSEIDX:NIFTY BANK"), "NIFTY BANK");
  assert.equal(indexOfSymbol("NSE:RELIANCE"), null);
  assert.equal(indexUnderlying("NIFTY 50"), "NIFTY");
  assert.equal(indexUnderlying("NIFTY BANK"), "BANKNIFTY");
  assert.equal(indexUnderlying("NIFTY IT"), null, "an index without listed options has none");
});

test("a scan row carries the engine's own headline, metrics and validation; nothing is re-scored", () => {
  const bars = Array.from({ length: 300 }, (_, i) => { const c = 100 + 10 * Math.sin(i / 9) + i * 0.05; return { t: 1_700_000_000 + i * 86400, o: c, h: c + 1, l: c - 1, c, v: 1000 }; });
  const out = MODULE_ENGINES.xtrend.run({ instrument: "NSE:TEST", exchange: "NSE", timeframe: "1D", source: "test", bars });
  const r = scanRow("NSE:TEST", "Test", out, "test");
  assert.equal(r.headline, out.headline);
  assert.equal(r.validation, out.meta.validation);
  assert.deepEqual(r.metrics, out.metrics.slice(0, 3).map((m) => ({ label: m.label, value: m.value })));
  assert.equal(r.lastBar, bars.at(-1)!.t);
  assert.ok(!("score" in r) && !("probability" in r));
  assert.equal(failedRow("NSE:X", "X", "no-data", "none").validation, "unavailable");
});

test("runLimited keeps order, caps concurrency and stops early", async () => {
  let live = 0, peak = 0;
  const got: number[] = [];
  await runLimited([1, 2, 3, 4, 5, 6, 7], 3, async (x) => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 5)); live--; return x * 2; }, (r, i) => { got[i] = r; });
  assert.deepEqual(got, [2, 4, 6, 8, 10, 12, 14]);
  assert.ok(peak <= 3);
  let n = 0;
  await runLimited([1, 2, 3, 4, 5, 6], 1, async (x) => x, () => { n++; }, () => n >= 2);
  assert.equal(n, 2);
  assert.ok(MAX_SCAN <= 100 && SCAN_CONCURRENCY <= 4, "a scan stays gentle on the data route");
});

test("every workspace: index → stocks or options picker, index scan, and a collapsible coverage section", () => {
  assert.match(ws, /<InstrumentBar symbol=\{symbol\} index=\{index\}/);
  assert.match(ws, /<IndexScan engine=\{engine\}/);
  assert.match(ws, /data-testid="ws-scan-unavailable"/, "products without an engine say so instead of a dead button");
  assert.match(ws, /<details className="group[^"]*" data-testid="ws-elements">[\s\S]{0,300}What this workspace covers/);
  assert.match(bar, /\/api\/markets\/constituents\?index=/);
  assert.match(bar, /\/api\/derivatives\/contracts\?underlying=/);
  // Scans run the engine on completed bars of each instrument through the same chart-data route.
  assert.match(scan, /\/api\/charts\/bars\?symbol=/);
  assert.match(scan, /completedCount\(list\.map\(\(x\) => x\.t\), tf, now\)/);
  assert.match(scan, /bars: list\.slice\(0, done\)/);
  assert.doesNotMatch(scan, /brokers\/(store|vault)|brokerSession|xalgo\//, "no broker credentials in the scan");
});
