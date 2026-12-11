import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { bsPrice } from "../lib/options/bs.ts";
import type { ChainInput, LegIn } from "../lib/intelligence/options/contract.ts";
import { chainAnalytics } from "../lib/intelligence/options/chain-analytics.ts";
import { provenance } from "../lib/intelligence/core/freshness.ts";
import { buildEquitySpec } from "../lib/intelligence/tradevision/zones.ts";
import { validateChartSpec, type Element } from "../lib/intelligence/tradevision/spec.ts";
import {
  DEFAULT_OPTIONVISION_LAYERS, optionVisionAvailability, optionVisionLevels, tradeVisionAvailability, tradeVisionGroups, tradeVisionOverlay, type OptionVisionData,
} from "../lib/xchart-pro/vision.ts";
import { BOTTOM_PANEL, INDICATOR_CATEGORY_PLANNED, LAYOUT_PRESETS, RIGHT_PANEL, TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

// ---------------- Fixtures from the real engines ----------------
const NOW = new Date("2026-11-18T05:30:00Z");
const EXPIRY = "2026-12-16";
function leg(S: number, K: number, right: "CE" | "PE", T: number): LegIn {
  const sigma = 0.14 + (Math.abs(K - S) / S) * 0.6;
  const p = Math.max(0.05, bsPrice({ S, K, T, r: 0.065, sigma, right }));
  const half = Math.max(0.05, p * 0.004);
  // OI peaks away from spot (calls above, puts below) so the concentration strikes are distinct from the ATM strike.
  const oi = Math.round(1e6 / (1 + Math.abs(K - (right === "CE" ? S + 500 : S - 500)) / 100));
  return { ltp: Math.round(p * 20) / 20, bid: Math.round((p - half) * 20) / 20, ask: Math.round((p + half) * 20) / 20, oi, oiChange: 1000, volume: 20000, iv: null, delta: null, gamma: null, theta: null, vega: null, greeksSource: null };
}
function chain(): ChainInput {
  const S = 24000, T = (Date.parse(`${EXPIRY}T10:00:00Z`) - NOW.getTime()) / (365 * 86400e3);
  const rows = [];
  for (let K = 23000; K <= 25000; K += 100) rows.push({ strike: K, ce: leg(S, K, "CE", T), pe: leg(S, K, "PE", T) });
  return { underlying: "NIFTY", kind: "index", spot: S, expiry: EXPIRY, lotSize: 75, rows, provenance: provenance({ source: "nse-bhavcopy", kind: "eod-file", exchangeTime: "2026-11-17", entitlement: "public-eod", now: NOW }), now: NOW };
}
function optionData(): OptionVisionData {
  // The real chainAnalytics return type must satisfy the terminal's structural type (checked by tsc here).
  const analytics: OptionVisionData["analytics"] = chainAnalytics(chain(), { direction: null, regime: null, atr: null });
  return { source: "eod", provenance: { exchangeTime: "2026-11-17" }, expiries: [EXPIRY], expiry: EXPIRY, lotSize: 75, analytics, termStructure: [] };
}
const DAY = 86400, IST = 19800;
/** Daily bars stamped at 09:15 IST, weekdays only. */
function dailyBars(n: number) {
  const out: { t: number; o: number; h: number; l: number; c: number; v: number }[] = [];
  let p = 1000, s = 7;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let d = Date.UTC(2025, 0, 1) / 1000; out.length < n; d += DAY) {
    const w = new Date(d * 1000).getUTCDay();
    if (w === 0 || w === 6) continue;
    const o = p; p *= 1 + (r() - 0.49) * 0.03;
    out.push({ t: d - IST + 9 * 3600 + 900, o, h: Math.max(o, p) * (1 + r() * 0.01), l: Math.min(o, p) * (1 - r() * 0.01), c: p, v: Math.round(1e6 * (0.5 + r())) });
  }
  return out;
}

// ---------------- OptionVision ----------------
test("OptionVision availability: NSE F&O underlyings only; hidden during replay before the last bar", () => {
  assert.deepEqual(optionVisionAvailability("NSE:RELIANCE", false), { ok: true, underlying: "RELIANCE" });
  assert.deepEqual(optionVisionAvailability("NSEIDX:NIFTY 50", false), { ok: true, underlying: "NIFTY" });
  assert.equal(optionVisionAvailability("NSEIDX:NIFTY 50", true).ok, false);
  for (const s of ["BINANCE:BTCUSDT", "NSEIDX:NIFTY IT", "NSE:", "garbage"]) assert.equal(optionVisionAvailability(s, false).ok, false, s);
});

test("OptionVision levels come from chainAnalytics values exactly; missing values draw nothing", () => {
  const d = optionData(), a = d.analytics, em = a.expectedMove;
  assert.ok(em.ivMove && em.ivMove > 0 && a.maxPain.strike);
  const lv = optionVisionLevels(d, DEFAULT_OPTIONVISION_LAYERS);
  const byId = Object.fromEntries(lv.map((l) => [l.id, l.price]));
  assert.equal(byId["ov-em-up"], a.spot! + em.ivMove!);
  assert.equal(byId["ov-em-dn"], a.spot! - em.ivMove!);
  assert.equal(byId["ov-mp"], a.maxPain.strike);
  assert.equal(byId["ov-st-up"], undefined, "straddle band is off by default");
  assert.deepEqual(lv.filter((l) => l.group === "concentration").map((l) => l.price).sort(), [...a.concentration.calls, ...a.concentration.puts].map((r) => r.strike).sort());
  // Straddle band when enabled: spot ± ATM straddle.
  const st = optionVisionLevels(d, { ...DEFAULT_OPTIONVISION_LAYERS, straddle: true }).find((l) => l.id === "ov-st-up")!;
  assert.equal(st.price, a.spot! + em.straddle!);
  // Nothing is estimated: no spot, no IV move, no max pain, empty OI → no levels.
  const empty: OptionVisionData = { ...d, analytics: { ...a, spot: null, expectedMove: { ...em, ivMove: null, straddle: null }, maxPain: { ...a.maxPain, strike: null }, concentration: { calls: [{ strike: 25000, oi: null, share: null }], puts: [] } } };
  assert.deepEqual(optionVisionLevels(empty, { expectedMove: true, straddle: true, maxPain: true, concentration: true }), []);
  // An implausible move (≥ spot) is not drawn.
  const huge: OptionVisionData = { ...d, analytics: { ...a, expectedMove: { ...em, ivMove: a.spot! * 2 } } };
  assert.equal(optionVisionLevels(huge, DEFAULT_OPTIONVISION_LAYERS).some((l) => l.group === "expectedMove"), false);
});

// ---------------- TradeVision ----------------
test("TradeVision availability: NSE equity, 1D, time-based chart, not in replay before the last bar", () => {
  const base = { symbol: "NSE:TCS", tf: "1D", replayBeforeEnd: false, priceAxis: false };
  assert.deepEqual(tradeVisionAvailability(base), { ok: true, code: "TCS" });
  assert.equal(tradeVisionAvailability({ ...base, tf: "1W" }).ok, false);
  assert.equal(tradeVisionAvailability({ ...base, symbol: "NSEIDX:NIFTY 50" }).ok, false);
  assert.equal(tradeVisionAvailability({ ...base, priceAxis: true }).ok, false);
  assert.equal(tradeVisionAvailability({ ...base, replayBeforeEnd: true }).ok, false);
});

test("TradeVision overlay places every validated engine element on the right bar or reports it", () => {
  const bars = dailyBars(320);
  const raw = buildEquitySpec("TCS", bars.slice(-300), null);
  const { spec, issues } = validateChartSpec(raw, { window: raw.window, indicatorIds: raw.elements.flatMap((e) => (e.kind === "indicator" ? [e.indicator] : [])) });
  assert.deepEqual(issues, []);
  assert.ok(spec.elements.some((e) => e.kind === "level"));
  const times = bars.map((b) => b.t);
  const o = tradeVisionOverlay(spec.elements, times, {});
  const levels = spec.elements.filter((e) => e.kind === "level");
  assert.equal(o.levels.length, levels.length);
  for (const l of levels) assert.equal(o.levels.find((x) => x.id === l.id)!.price, l.price);
  for (const z of o.zones) assert.ok(z.from >= 0 && z.to < times.length && z.from <= z.to && z.low <= z.high);
  for (const m of o.markers) assert.ok(m.index >= 0 && m.index < times.length);
  // Every element is drawn, listed or skipped with a reason.
  assert.equal(o.levels.length + o.zones.length + o.markers.length + o.listed.length + o.skipped.length, spec.elements.length);
  // Groups reuse the TradeVision page's layer definitions.
  assert.ok(tradeVisionGroups(spec.elements).every((g) => g.count > 0));
});

test("TradeVision overlay: date matching, open zones, hidden groups, and no snapping across bars", () => {
  const bars = dailyBars(60), times = bars.map((b) => b.t);
  const base = { source: "engine" as const, evidence: "test" };
  const els: Element[] = [
    { ...base, id: "lv", kind: "level", role: "support", label: "Support", price: 950 },
    { ...base, id: "bad", kind: "level", role: "support", label: "Bad", price: -1 },
    // Zone given at 00:00 IST of the 10th bar's date: starts on that bar (date match, not exact timestamp).
    { ...base, id: "zn", kind: "zone", role: "demand", label: "Demand", from: times[10] - (9 * 3600 + 900), to: null, low: 900, high: 920 },
    { ...base, id: "future", kind: "zone", role: "supply", label: "Later", from: times[59] + 30 * DAY, to: null, low: 1, high: 2 },
    { ...base, id: "mk", kind: "marker", time: times[20] + 3600, position: "belowBar", shape: "arrowUp", label: "Signal" },
    // A Saturday (no bar): reported, not moved to Friday or Monday.
    { ...base, id: "sat", kind: "marker", time: (() => { let t = times[30]; while (new Date((t + IST) * 1000).getUTCDay() !== 6) t += DAY; return t; })(), position: "aboveBar", shape: "circle", label: "Weekend" },
    { ...base, id: "ind", kind: "indicator", indicator: "ema", params: { length: 20 }, label: "EMA 20" },
    { ...base, id: "plan-entry", kind: "level", role: "entry", label: "Entry", price: 1000 },
  ];
  const o = tradeVisionOverlay(els, times, { plan: false });
  assert.deepEqual(o.levels.map((l) => l.id), ["lv"]);
  assert.deepEqual(o.zones.map((z) => [z.id, z.from, z.to, z.extendRight]), [["zn", 10, 59, true]]);
  assert.deepEqual(o.markers.map((m) => [m.id, m.index, m.position]), [["mk", 20, "below"]]);
  assert.deepEqual(o.listed.map((l) => l.id), ["ind"]);
  assert.deepEqual(o.skipped.map((s) => s.id).sort(), ["bad", "future", "sat"]);
  assert.equal(o.levels.some((l) => l.id === "plan-entry"), false, "hidden group is not drawn");
});

// ---------------- Integration ----------------
test("workspace: OptionVision and TradeVision entries run terminal actions; options indicators stay planned with a reason", () => {
  for (const a of ["optionvision", "tradevision"]) assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes(a));
  const gamma = TOP_MENUS.find((m) => m.id === "gamma")!;
  assert.equal(gamma.items.find((i) => i.id === "optionvision")?.status, "active");
  const ai = TOP_MENUS.find((m) => m.id === "ai")!;
  assert.equal(ai.status, "active");
  assert.equal(ai.items.find((i) => i.id === "tradevision")?.status === "active" && (ai.items.find((i) => i.id === "tradevision") as { action?: string }).action, "tradevision");
  assert.equal((RIGHT_PANEL.find((i) => i.id === "optionvision") as { action?: string }).action, "optionvision");
  assert.equal((BOTTOM_PANEL.find((i) => i.id === "ai") as { action?: string }).action, "tradevision");
  assert.equal((LAYOUT_PRESETS.find((p) => p.id === "options") as { action?: string }).action, "optionvision");
  const og = INDICATOR_CATEGORY_PLANNED["Options and Greeks"]!;
  assert.equal(og.status, "planned");
  assert.notEqual(og.package, "B.28");
  const src = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  for (const a of ["optionvision", "tradevision"]) assert.match(src, new RegExp(`\\b${a}: \\(\\) =>`));
});

test("no second engine: the terminal calls the existing gated routes and reuses the TradeVision layer definitions", () => {
  const hook = readFileSync("components/chart/pro/use-chart-vision.ts", "utf8");
  assert.match(hook, /\/api\/intelligence\/option-chain\/analyze/);
  assert.match(hook, /\/api\/intelligence\/tradevision\?/);
  for (const r of ["app/api/intelligence/option-chain/analyze/route.ts", "app/api/intelligence/tradevision/route.ts"]) {
    assert.ok(existsSync(r));
    assert.match(readFileSync(r, "utf8"), /isEnabled\("MARKET_ANALYTICS"\)|requireFlag\("MARKET_ANALYTICS"\)/, `${r} keeps its feature flag`);
  }
  const lib = readFileSync("lib/xchart-pro/vision.ts", "utf8");
  assert.match(lib, /from "\.\.\/intelligence\/tradevision\/render\.ts"/);
  assert.doesNotMatch(lib, /maxPain\(|bsPrice|chainAnalytics\(/, "no analytics are recomputed on the terminal");
});
