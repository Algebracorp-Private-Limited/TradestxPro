/**
 * Dhan and NSE data capability assessment (B.32): register integrity against the repository, the feature matrix
 * rules, and the read-only owner probe (endpoint whitelist, analysers that never leak values, route wiring).
 * Fixtures below are SYNTHETIC response shapes written for these tests, not market data.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { DATA_FIELDS, FEATURE_MATRIX, INTERPRETATION_RULES, capabilitySummary, renderCapabilityMarkdown, testResult } from "../lib/xchart-pro/data-capability.ts";
import {
  DEFAULT_TARGETS, DHAN_PROBES, PROBE_ENDPOINTS, PROBE_SPACING_MS, analyseChain, analyseExpiryList, analyseMasterHeader, analyseQuote, dhanError, observe, shapeOf, summarise,
} from "../lib/xchart-pro/dhan-probe.ts";
import { WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

const SPEC_FIELDS = [
  "Equity OHLCV", "Index OHLCV", "Futures OHLCV", "Options premium OHLCV", "Historical expired-options data", "Live market feed", "Last traded price",
  "Last traded quantity", "Last trade timestamp", "Cumulative traded volume", "Best bid and ask", "Market depth", "Five-level depth", "Twenty-level depth",
  "Full-depth products", "Individual executed trade events", "Trade identifiers", "Aggressor-side classification", "Order-book snapshots",
  "Incremental order-book events", "Market by Price data", "Market by Order data", "Individual order identifiers", "Order additions", "Order modifications",
  "Order cancellations", "Open Interest", "Historical OI", "Option-chain data", "Implied volatility", "Greeks", "Exchange instrument master", "Expiry",
  "Strike", "Lot size", "Tick size", "Exchange session calendars",
];
const SPEC_FEATURES = [
  "Technical indicators", "Statistical trendlines", "Volume profiles", "OI intelligence", "Modelled GEX", "DOM", "Liquidity heatmap", "True footprint",
  "True cumulative delta", "Big Trades", "Iceberg detection", "Queue analysis", "Historical order-book replay", "Actual dealer positioning",
];
const ATTRS = ["provider", "endpoint", "subscription", "coverage", "frequency", "timestamp", "history", "rateLimit", "connections", "storage", "display", "redistribution"] as const;
const byId = new Map(DATA_FIELDS.map((f) => [f.id, f]));

test("all 37 B.32 fields, in specification order, each with every attribute and a test result", () => {
  assert.deepEqual(DATA_FIELDS.map((f) => f.name), SPEC_FIELDS);
  assert.equal(byId.size, DATA_FIELDS.length, "unique ids");
  for (const f of DATA_FIELDS) {
    for (const a of ATTRS) assert.ok(typeof f[a] === "string" && f[a].length > 0, `${f.id}.${a}`);
    assert.ok(testResult(f).length > 0);
    assert.ok(!/^verified|^tested|pass/i.test(testResult(f)), `${f.id}: no test is claimed without a recorded run`);
  }
  const s = capabilitySummary();
  assert.equal(s.fields, 37);
  assert.equal(s.availability["not-documented"], 9, "trade, order-level and incremental-book fields are not offered");
});

test("integration claims are backed by repository code, and every Dhan endpoint the app calls is recorded", () => {
  for (const f of DATA_FIELDS) {
    const i = f.integration;
    if (i.status === "integrated" || i.status === "partial") {
      assert.ok(i.files.length && i.marker, `${f.id}: integrated fields name their code`);
      for (const file of i.files) assert.ok(existsSync(file), `${f.id}: ${file}`);
      assert.ok(i.files.some((file) => readFileSync(file, "utf8").includes(i.marker!)), `${f.id}: '${i.marker}' in ${i.files.join(", ")}`);
    }
    assert.equal(i.status === "not-available", f.availability === "not-documented", `${f.id}: not-available ⇔ not documented`);
    if (f.availability === "not-documented") assert.equal(f.endpoint, "—");
    if (f.availability === "documented" && f.provider.startsWith("Dhan")) assert.ok(/None assumed|Do not republish/.test(f.redistribution), `${f.id}: no redistribution assumed`);
  }
  // Reverse check: scan the app for Dhan REST paths; each must appear in some field's endpoint.
  const files: string[] = [];
  const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(n)) files.push(p); } };
  walk("lib"); walk("app");
  const used = new Set<string>();
  for (const p of files) {
    if (p.endsWith("dhan-probe.ts") || p.endsWith("data-capability.ts")) continue;
    const s = readFileSync(p, "utf8");
    for (const m of s.matchAll(/(?:api\.dhan\.co\/v2|\$\{DHAN\})(\/[a-z/]+)/g)) used.add(m[1]);
  }
  assert.ok(used.size >= 5, [...used].join(" "));
  const all = DATA_FIELDS.map((f) => f.endpoint).join(" ");
  for (const path of used) assert.ok(all.includes(path), `endpoint ${path} is called by the app but missing from the register`);
});

test("feature matrix: the 14 required rows; classes agree with the data the true feature needs", () => {
  assert.deepEqual(FEATURE_MATRIX.map((r) => r.feature), SPEC_FEATURES);
  for (const r of FEATURE_MATRIX) {
    assert.ok(r.classes.length >= 1 && r.note && r.minimum, r.feature);
    for (const n of r.needs) assert.ok(byId.has(n), `${r.feature}: unknown field ${n}`);
    const missing = r.needs.filter((n) => byId.get(n)!.availability === "not-documented");
    if (r.classes[0] === "S") assert.equal(missing.length, 0, `${r.feature}: S cannot depend on unavailable data`);
    if (r.classes.includes("N") && r.needs.length) assert.ok(missing.length > 0, `${r.feature}: N must name the missing data`);
    if (missing.length) assert.ok(r.classes.some((c) => c === "N" || c === "A"), `${r.feature}: missing data → N, or a labelled approximation`);
  }
  const dealer = FEATURE_MATRIX.find((r) => r.feature === "Actual dealer positioning")!;
  assert.ok(!dealer.classes.includes("S") && /Never shown as dealer positioning/.test(dealer.note));
  assert.ok(/never dealer positioning/i.test(FEATURE_MATRIX.find((r) => r.feature === "Modelled GEX")!.note));
  assert.ok(FEATURE_MATRIX.find((r) => r.feature === "Volume profiles")!.classes.includes("A"));
  assert.ok(INTERPRETATION_RULES.some((r) => /not independently identified trade events/.test(r)));
  assert.ok(INTERPRETATION_RULES.some((r) => /resting liquidity, never executed/.test(r)));
  assert.ok(INTERPRETATION_RULES.some((r) => /does not grant/.test(r)));
});

test("probe: read-only endpoints only, spaced inside published limits, linked to the register", () => {
  for (const e of PROBE_ENDPOINTS) assert.ok(/^\/(charts|optionchain|marketfeed)\//.test(e + "/"), e);
  assert.ok(!PROBE_ENDPOINTS.some((e) => /order|position|holding|fund|ledger|trade|kill|margin/i.test(e)));
  assert.ok(PROBE_SPACING_MS.data >= 200 && PROBE_SPACING_MS.quote >= 1000 && PROBE_SPACING_MS.chain >= 3000);
  const now = new Date("2026-12-10T06:00:00Z");
  const full = { ...DEFAULT_TARGETS, future: { id: "1", label: "f" }, option: { id: "2", label: "o" }, expiry: "2026-12-16" };
  for (const p of DHAN_PROBES) {
    for (const f of p.fields) assert.ok(byId.has(f), `${p.id}: ${f}`);
    const req = p.build(full, now);
    assert.ok(!("skip" in req), p.id);
    if ("endpoint" in req) assert.ok((PROBE_ENDPOINTS as readonly string[]).includes(req.endpoint), p.id);
    else assert.ok(req.url.startsWith("https://images.dhan.co/") && req.range === "bytes=0-4095");
  }
  assert.ok("skip" in DHAN_PROBES.find((p) => p.id === "option-chain")!.build(DEFAULT_TARGETS, now), "chain waits for an expiry");
  for (const f of DATA_FIELDS) if (f.probe) assert.ok(DHAN_PROBES.find((p) => p.id === f.probe)?.fields.includes(f.id), `${f.id} → ${f.probe}`);
});

test("analysers report shapes and counts, never values", () => {
  const P = 98765.43, Q = 4321987; // distinctive synthetic numbers that must not appear in any output
  const t0 = Date.UTC(2026, 11, 9, 3, 45) / 1000; // 09:15 IST
  const bars = { open: [P, P], high: [P + 1, P + 1], low: [P - 1, P - 1], close: [P, P], volume: [Q, 0], timestamp: [t0, t0 + 300], open_interest: [Q, Q] };
  const fut = observe(DHAN_PROBES.find((p) => p.id === "future-intraday")!, 200, 120, bars);
  assert.equal(fut.outcome, "ok");
  assert.deepEqual(fut.fields, { "futures-ohlcv": "present", "historical-oi": "present" });
  assert.ok(fut.facts.includes("bars aligned to 09:15 IST + n × 5 min: 2/2"), fut.facts.join("\n"));
  assert.ok(fut.facts.some((f) => f === "bars with volume > 0: 1"));
  assert.ok(fut.facts.some((f) => f === "bars violating low ≤ open/close ≤ high: 0"));
  const quote = { data: { NSE_EQ: { "2885": { last_price: P, last_quantity: Q, last_trade_time: "09/12/2026 15:29:59", volume: Q, depth: { buy: Array.from({ length: 5 }, () => ({ price: P, quantity: Q, orders: 3 })), sell: Array.from({ length: 5 }, () => ({ price: P, quantity: Q, orders: 2 })) } } } } };
  const q = analyseQuote(quote);
  assert.equal(q.fields["depth-5"], "present");
  assert.equal(q.fields.mbp, "present");
  assert.ok(q.facts.some((f) => f.includes("last_trade_time format 99/99/9999 99:99:99")));
  assert.ok(q.facts.some((f) => f.endsWith("trade id or aggressor field: absent")));
  const chain = { data: { last_price: P, oc: { "24000.000000": { ce: { last_price: P, implied_volatility: 12.5, oi: Q, top_bid_price: P, top_ask_price: P, greeks: { delta: 0.5, gamma: 0.001, theta: -5, vega: 10 } }, pe: { last_price: P, implied_volatility: 0, oi: 0 } } } } };
  const c = analyseChain(chain);
  assert.deepEqual(c.fields, { "option-chain": "present", iv: "present", greeks: "present", oi: "present", "bid-ask": "present", strike: "present" });
  const ex = analyseExpiryList({ data: ["2026-12-23", "2026-12-16"] });
  assert.equal(ex.first, "2026-12-16");
  const m = analyseMasterHeader("SEM_EXM_EXCH_ID,SEM_SMST_SECURITY_ID,SEM_LOT_UNITS,SEM_EXPIRY_DATE,SEM_STRIKE_PRICE,SEM_TICK_SIZE\nNSE,1,1,,,0.05");
  assert.equal(m.fields["lot-size"], "present");
  assert.equal(m.fields["tick-size"], "present");
  const out = JSON.stringify([fut, q, c, m]);
  for (const v of ["98765", "4321987", "0.05"]) assert.ok(!out.includes(v), `value ${v} leaked`);
  assert.equal(shapeOf("2026-12-16 09:15:00"), "9999-99-99 99:99:99");
  const empty = observe(DHAN_PROBES[0], 200, 10, { open: [], timestamp: [] });
  assert.equal(empty.outcome, "no-data");
});

test("errors keep only the code and a short message; summary separates confirmed from unconfirmed", () => {
  assert.equal(dhanError(401, { errorType: "Invalid_Authentication", errorCode: "DH-901", errorMessage: "Client ID or user generated access token is invalid or expired." }), "HTTP 401 · DH-901 · Client ID or user generated access token is invalid or expired. · session expired or not entitled");
  assert.match(dhanError(429, {}), /rate limited/);
  const err = observe(DHAN_PROBES.find((p) => p.id === "quote")!, 401, 50, { errorCode: "DH-901", errorMessage: "x" });
  assert.equal(err.outcome, "error");
  const s = summarise([err, { probe: "equity-daily", label: "", outcome: "ok", fields: { "equity-ohlcv": "present" }, facts: [] }]);
  assert.deepEqual(s.verified, ["equity-ohlcv"]);
  assert.ok(s.notVerified.includes("depth-5") && !s.notVerified.includes("equity-ohlcv"));
});

test("route and runner: caller's own session, rate limited, token never returned, no code execution", () => {
  const route = readFileSync("app/api/xchart/data-probe/route.ts", "utf8");
  assert.match(route, /userHandler/);
  assert.match(route, /rateLimit\("dataProbe", user\.id\)/);
  assert.match(route, /brokerSession\(user\.id, "dhan"\)/);
  const run = readFileSync("lib/xchart-pro/dhan-probe-run.ts", "utf8");
  assert.match(run, /^import "server-only";/);
  assert.equal((run.match(/accessToken/g) ?? []).length, 1, "token used once, in the request header");
  assert.match(run, /fetch\(DHAN_API \+ req\.endpoint/);
  assert.ok(!/fetch\((?!req\.url|DHAN_API)/.test(run), "no other fetch targets");
  for (const src of [route, run, readFileSync("lib/xchart-pro/dhan-probe.ts", "utf8")]) assert.ok(!/\beval\(|new Function\(/.test(src));
  assert.match(readFileSync("lib/brokers/store.ts", "utf8"), /export async function brokerSession\(userId: number, broker: BrokerId\)/);
});

test("XChart wiring and the generated document", () => {
  assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes("data-capability"));
  const term = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  assert.match(term, /"data-capability": \(\) => setDataCapOn\(true\)/);
  assert.match(term, /<DataCapabilityPanel onClose=/);
  assert.ok((term.match(/setDataCapOn\(true\)/g) ?? []).length >= 3, "reachable from the action, Settings and Instrument details");
  const ui = readFileSync("components/chart/pro/data-capability-panel.tsx", "utf8");
  assert.match(ui, /\/api\/xchart\/data-probe/);
  assert.ok(!/deepcharts/i.test(ui));
  assert.equal(readFileSync("docs/project/XCHART_DATA_CAPABILITY_ASSESSMENT.md", "utf8"), renderCapabilityMarkdown() + "\n");
  for (const d of ["XCHART_DHAN_FEASIBILITY_REPORT.md", "XCHART_MARKET_DATA_CAPABILITY_MATRIX.md"]) assert.match(readFileSync(`docs/project/${d}`, "utf8"), /Superseded by B\.32/);
});
