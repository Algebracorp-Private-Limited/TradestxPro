import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classifyMarket, equityBoard, markRepeatedBoards, sectorRotation, strategyBoard, MARKET_REGIMES, OPPORTUNITY_CLASSES, UNAVAILABLE_SOURCES } from "../lib/intelligence/xi/market.ts";
import type { Regime } from "../lib/intelligence/technical/regime.ts";
import type { EquitySetup } from "../lib/intelligence/equity/setup.ts";
import type { Perf } from "../lib/market/indices.ts";

const regime = (primary: Regime["primary"], flags: Regime["flags"] = [], direction = 0): Regime =>
  ({ primary, flags, direction, confidence: "medium", metrics: { adx: 30 } } as unknown as Regime);

test("the market is classified into the programme's ten classes from the regime engine's label and flags", () => {
  assert.equal(MARKET_REGIMES.length, 10);
  const cases: [Regime["primary"], Regime["flags"], string][] = [
    ["Strong bullish trend", [], "Strong bullish"], ["Moderate bullish trend", [], "Moderate bullish"],
    ["Strong bearish trend", [], "Strong bearish"], ["Moderate bearish trend", [], "Moderate bearish"],
    ["Breakout", [], "Moderate bullish"], ["Breakdown", [], "Moderate bearish"],
    ["Sideways market", [], "Range-bound"], ["Mean-reversion regime", [], "Range-bound"],
    ["Low-volatility consolidation", [], "Consolidation"], ["High-volatility consolidation", [], "Consolidation"],
    ["Sideways market", ["Volatility expansion"], "Volatility expansion"], ["Uncertain market", ["Volatility expansion"], "Volatility expansion"],
    ["Low-volatility consolidation", ["Volatility contraction"], "Volatility contraction"],
    ["Event-driven uncertainty", [], "Event-driven"], ["Sideways market", ["Event-driven market"], "Event-driven"],
    ["Uncertain market", [], "Uncertain"],
  ];
  for (const [p, f, want] of cases) assert.equal(classifyMarket(regime(p, f)).regime, want, `${p} + ${f.join(",")}`);
  // A trend keeps its class; the volatility flag is reported alongside, not instead.
  const t = classifyMarket(regime("Strong bullish trend", ["Volatility expansion"], 0.8));
  assert.equal(t.regime, "Strong bullish");
  assert.deepEqual(t.also, ["Strong bullish", "Volatility expansion"]);
  // Uncertain contraction without a range stays Uncertain (contraction alone is not a regime).
  assert.equal(classifyMarket(regime("Uncertain market", ["Volatility contraction"])).regime, "Uncertain");
});

test("sector rotation quadrants come from 1-week and 1-month performance relative to the benchmark", () => {
  const p = (w: number | null, m: number | null): Perf => ({ "1d": 0, "1w": w, "1m": m, "3m": null, "6m": null, "1y": null, ytd: null });
  const r = sectorRotation([
    { key: "NIFTY 50", perf: p(1, 2) },
    { key: "LEAD", perf: p(2, 5) }, { key: "WEAK", perf: p(0, 4) }, { key: "IMPR", perf: p(3, 1) }, { key: "LAG", perf: p(-1, -3) }, { key: "GAP", perf: p(null, 1) },
  ], "NIFTY 50");
  const q = Object.fromEntries(r.rows.map((x) => [x.key, x.quadrant]));
  assert.deepEqual(q, { LEAD: "Strong, gaining", WEAK: "Strong, fading", IMPR: "Weak, gaining", LAG: "Weak, fading", GAP: null });
  assert.equal(r.rows[0].key, "LEAD", "sorted by 1-month relative strength");
  assert.equal(r.rows.find((x) => x.key === "LEAD")!.rs1m, 3);
  assert.ok(!r.rows.some((x) => x.key === "NIFTY 50"));
});

const setup = (symbol: string, status: EquitySetup["status"], score: number | null, over: Partial<EquitySetup> = {}): EquitySetup =>
  ({ symbol, name: symbol, sector: "IT", horizon: "swing", status, direction: "long", setup: "Trend pullback", confirmation: null, reasonsToAvoid: [], missing: [], rewardRisk: 2, score: score === null ? null : { total: score }, ...over } as unknown as EquitySetup);

test("the opportunity board always produces research: qualified setups, or watchlist candidates with unmet conditions", () => {
  const none = equityBoard("swing", [
    setup("AAA", "WATCHLIST", 55, { confirmation: "close above 1,250 on volume", reasonsToAvoid: ["Reward:risk 1.2 is below 1.5"] }),
    setup("BBB", "WATCHLIST", 62), setup("CCC", "AVOID", 70), setup("DDD", "NO TRADE", 10),
  ]);
  assert.equal(none.qualified.length, 0);
  assert.deepEqual(none.watchlist.map((c) => c.symbol), ["BBB", "AAA"], "watchlist ranked by score");
  assert.deepEqual(none.watchlist[1].unmet, ["Confirmation: close above 1,250 on volume", "Reward:risk 1.2 is below 1.5"]);
  assert.match(none.note, /No setup qualifies\. 2 watchlist candidate/);
  const some = equityBoard("positional", [setup("X", "WAIT FOR CONFIRMATION", 60), setup("Y", "ENTER IF CONFIRMED", 50), setup("Z", "WATCHLIST", 90)]);
  assert.deepEqual(some.qualified.map((c) => c.symbol), ["Y", "X"], "ENTER IF CONFIRMED first");
  assert.match(some.note, /still needs its confirmation/);
  const empty = equityBoard("investment", [setup("Q", "NO TRADE", 5)]);
  assert.match(empty.note, /none is close enough/);
});

test("intraday and scalping boards say why they are not researched instead of listing empty results", () => {
  const why = "intraday bar history is not available on the platform; intraday setups are not generated from daily bars";
  const b = equityBoard("intraday", [setup("A", "INSUFFICIENT DATA", null, { reasonsToAvoid: [why] }), setup("B", "INSUFFICIENT DATA", null, { reasonsToAvoid: [why] })]);
  assert.equal(b.unavailable, why);
  assert.match(b.note, /^Not researched: intraday bar history/);
  // Mixed reasons are not collapsed into one claim.
  assert.equal(equityBoard("swing", [setup("A", "INSUFFICIENT DATA", null, { reasonsToAvoid: ["data is stale"] }), setup("B", "INSUFFICIENT DATA", null, { reasonsToAvoid: ["need 60 bars"] })]).unavailable, null);
});

test("every opportunity class of the programme is covered; strategy boards state that ranks are not probabilities", () => {
  assert.deepEqual(OPPORTUNITY_CLASSES.map((c) => c.id), ["investment", "swing", "positional", "intraday", "scalping", "hedging", "strategy"]);
  const s = strategyBoard("hedging", "NIFTY", [{ name: "Protective Put with Futures (−2)", view: "Bullish", score: 61, maxLoss: 4000, note: "" }], null);
  assert.match(s.note, /not probabilities/);
  assert.match(strategyBoard("strategy", "NIFTY", [], "no NIFTY option chain is available").note, /^Not researched/);
  for (const id of ["economic-calendar", "announcements", "earnings", "news", "global", "flows", "events"]) assert.ok(UNAVAILABLE_SOURCES.some((u) => u.id === id), id);
});

test("the brief reuses the engines: one regime per stock shared by every horizon, the shared context, the movers query", () => {
  const src = readFileSync("lib/intelligence/xi/market-server.ts", "utf8");
  assert.equal((src.match(/detectRegime\(/g) ?? []).length, 1);
  assert.match(src, /analyzeEquity\(\{[^}]*regime,/, "the per-stock regime is passed to every horizon");
  assert.match(src, /new ResearchContext\(/);
  assert.match(src, /queryEquities\(sql, \{ filters: \{\}, category/);
  assert.match(src, /strategyRanking\("hedges"\)/);
  assert.match(src, /invalid: ohlcInconsistent\(b\)/, "each stock's bars keep the same OHLC validation as dailyBars");
  assert.match(src, /\.\.\.eq\.prov\]\)/, "every stock's provenance reaches verification; none is filtered out first");
  assert.match(src, /verify\(\[\], /, "the brief runs the same verification as the orchestrator");
  assert.doesNotMatch(src, /placeOrder|\/orders/i);
  const page = readFileSync("app/(terminal)/agent/xintelligence/market/page.tsx", "utf8");
  assert.match(page, /if \(!isAdmin\(user\)\) notFound\(\)/);
  assert.doesNotMatch(page, /\.stop\b|\.targets\b|\.entry\b/, "no entry, stop or target on the board");
});

test("a board that repeats an earlier board's candidates says so instead of looking independent", () => {
  const list = [setup("A", "ENTER IF CONFIRMED", 70), setup("B", "WATCHLIST", 50)];
  const [inv, swing, pos] = markRepeatedBoards([equityBoard("investment", list), equityBoard("swing", list), equityBoard("positional", [setup("C", "WATCHLIST", 40)])]);
  assert.equal(inv.repeats, undefined);
  assert.equal(swing.repeats, "investment");
  assert.match(swing.note, /Same candidates as Investment.*time exit \(10 sessions here\)/);
  assert.equal(pos.repeats, undefined);
});

test("the shared OHLC check flags a bar whose open or close lies outside its range", async () => {
  const { ohlcInconsistent } = await import("../lib/intelligence/market-data/data.ts");
  assert.equal(ohlcInconsistent([{ t: 1, o: 10, h: 12, l: 9, c: 11, v: 1 }]), false);
  assert.equal(ohlcInconsistent([{ t: 1, o: 13, h: 12, l: 9, c: 11, v: 1 }]), true, "open above high");
  assert.equal(ohlcInconsistent([{ t: 1, o: 10, h: 12, l: 9, c: 8, v: 1 }]), true, "close below low");
});

test("one invalid stock among valid stocks of the same session still blocks the brief", async () => {
  const { verify } = await import("../lib/intelligence/xi/master.ts");
  const { provenance } = await import("../lib/intelligence/core/freshness.ts");
  const now = new Date("2026-12-18T14:00:00Z");
  const p = (invalid: boolean) => provenance({ source: "nse-equity-bhavcopy", kind: "eod-file", exchangeTime: "2026-12-18", entitlement: "public-eod", now, invalid });
  assert.equal(verify([], [p(false), p(false)]).blocking.length, 0);
  assert.ok(verify([], [p(false), p(true), p(false)]).blocking.some((b) => /nse-equity-bhavcopy/.test(b)));
});
