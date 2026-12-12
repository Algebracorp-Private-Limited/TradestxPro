/**
 * B.50 microstructure integration and acceptance (Milestone 8, B.33–B.49). These tests run the whole chain on one input
 * and check that every module agrees with the one before it, that the chain is causal end to end, that approximations
 * stay flagged through every step, and that missing or invalid input fails safely. Per-module tests stay in their own
 * files. All trades and order books are synthetic fixtures; nothing here is a market measurement or a real AI answer.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { DepthSnapshot, QuoteEvent, TradeEvent } from "../lib/xchart-pro/contracts/market-data.ts";
import type { Provenance } from "../lib/xchart-pro/contracts/provenance.ts";
import { footprintFromIntervals, footprintFromTrades } from "../lib/xchart-pro/flow/footprint.ts";
import { deltaSeries } from "../lib/xchart-pro/flow/delta.ts";
import { flowEvents } from "../lib/xchart-pro/flow/absorption.ts";
import { tapeFromIntervals, tapeFromTrades } from "../lib/xchart-pro/flow/tape.ts";
import { aggregateTrades } from "../lib/xchart-pro/flow/big-trades.ts";
import { parseRecording } from "../lib/xchart-pro/flow/import.ts";
import { inferFlowFromSnapshots } from "../lib/xchart-pro/microstructure/trades.ts";
import { RECORD_FORMAT, SnapshotRecorder, toLine } from "../lib/xchart-pro/microstructure/recorder.ts";
import { bookMetrics } from "../lib/xchart-pro/microstructure/book.ts";
import { domLadder } from "../lib/xchart-pro/liquidity/dom.ts";
import { analyzeOrderBook } from "../lib/xchart-pro/liquidity/orderbook.ts";
import { DEFAULT_HORIZONS, liquidityEventStudy } from "../lib/xchart-pro/liquidity/liquidity-backtest.ts";
import { ORDER_FLOW_STRATEGIES, footprintStrategyBars, runFlowStrategy } from "../lib/xchart-pro/strategy/order-flow.ts";
import { flowBacktest } from "../lib/xchart-pro/strategy/flow-backtest.ts";
import { microstructureFacts, microstructurePayload, validateMicroInput, type MicroFacts } from "../lib/intelligence/microstructure/consensus.ts";
import {
  BOOK_LIMITS, bookEngineInput, bookFactIds, bookFacts, bookFactsForPrompt, bookProblems, bookRuleReading, orderBookConsensus, orderBookPayload, validateBookInput,
  XCHART_ORDERBOOK, type BookAnswer, type BookFacts,
} from "../lib/intelligence/microstructure/orderbook-consensus.ts";
import { AIClient } from "../lib/intelligence/ai-providers/client.ts";
import { MockProvider } from "../lib/intelligence/ai-providers/providers.ts";
import type { ConsensusMember } from "../lib/intelligence/ai-providers/consensus.ts";

const P = (t: number, entitlement: Provenance["entitlement"] = "licensed"): Provenance => ({ provider: "Test", instrument: "NSE:TEST", exchange: "NSE", exchangeTime: t, receiptTime: t, quality: "provider", freshness: "historical", entitlement, nature: "observed", missing: [] });
const mulberry = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** Two NSE sessions of trades, 12 a minute, sides mostly following the tick, ~6% unknown. */
function trades(seed = 3): TradeEvent[] {
  const rnd = mulberry(seed), out: TradeEvent[] = [];
  let px = 500, n = 0;
  for (let d = 0; d < 2; d++) {
    const open = Date.UTC(2026, 11, 7 + d, 3, 45) / 1000;
    for (let m = 0; m < 375; m++) for (let k = 0; k < 12; k++) {
      const up = rnd() < 0.5;
      px = Math.round((px + (up ? 0.05 : -0.05) * Math.ceil(rnd() * 2)) * 20) / 20;
      const side: TradeEvent["side"] = rnd() < 0.06 ? "unknown" : rnd() < 0.72 ? (up ? "buy-aggressor" : "sell-aggressor") : up ? "sell-aggressor" : "buy-aggressor";
      out.push({ p: P(open + m * 60 + k * 5), price: px, qty: 1 + Math.floor(rnd() ** 3 * 300), tradeId: `t${++n}`, side, sideMethod: side === "unknown" ? "none" : "exchange-flag" });
    }
  }
  return out;
}
const TR = trades();
const OPTS = { timeframeS: 300, tick: 0.05 };
const FP = footprintFromTrades(TR, OPTS, Infinity);

/** A recording-like stream: one depth snapshot every 2 s with quotes in between (30 minutes). */
function book(seed = 9, n = 900) {
  const rnd = mulberry(seed), snaps: DepthSnapshot[] = [], quotes: QuoteEvent[] = [];
  let mid = 1000, vol = 0;
  const t0 = Date.UTC(2026, 11, 7, 4, 0) / 1000;
  for (let i = 0; i < n; i++) {
    mid += Math.round((rnd() - 0.5) * 2) * 0.05;
    const b = +(mid - 0.025).toFixed(2), a = +(mid + 0.025).toFixed(2);
    const lv = (p: number, d: number, tilt: number) => Array.from({ length: 5 }, (_, k) => ({ price: +(p + d * k * 0.05).toFixed(2), qty: Math.round((60 + rnd() * 200) * tilt + (rnd() < 0.04 ? 3000 : 0)) }));
    snaps.push({ p: P(t0 + i * 2, "user-broker-session"), levels: 5, bids: lv(b, -1, 1.4), asks: lv(a, 1, 1) });
    vol += Math.round(rnd() * 300);
    quotes.push({ p: P(t0 + i * 2 + 1, "user-broker-session"), ltp: rnd() < 0.5 ? b : a, cumVolume: vol, bid: b, ask: a });
  }
  return { snaps, quotes };
}
const BK = book();

test("trades chain: footprint, delta, tape, prints, strategy bars and AI facts agree on the same volume", () => {
  const vol = TR.reduce((a, t) => a + t.qty, 0);
  assert.equal(FP.bars.reduce((a, b) => a + b.volume, 0), vol, "footprint keeps every share");
  const ds = deltaSeries(FP);
  assert.equal(ds.bars.length, FP.bars.length);
  ds.bars.forEach((d, i) => {
    const b = FP.bars[i];
    assert.equal(d.buy, b.ask); assert.equal(d.sell, b.bid); assert.equal(d.unknown, b.unknown); assert.equal(d.delta, b.delta);
  });
  const tape = tapeFromTrades(TR);
  assert.equal(tape.rows.length, TR.length);
  assert.equal(tape.rows.reduce((a, r) => a + r.qty, 0), vol, "tape keeps every share");
  assert.equal(aggregateTrades(tape.rows).reduce((a, p) => a + p.qty, 0), vol, "aggregated prints keep every share");
  const { bars } = footprintStrategyBars(FP);
  const finals = FP.bars.filter((b) => b.final);
  assert.equal(bars.close.length, finals.length);
  // The AI facts are recomputed from the browser payload and match the footprint they came from.
  const v = validateMicroInput(microstructurePayload(FP));
  assert.ok("input" in v);
  const f = microstructureFacts(v.input) as MicroFacts;
  const sent = finals.slice(-240);
  assert.equal(f.summary.delta, Math.round(sent.reduce((a, b) => a + b.delta, 0) * 100) / 100);
  assert.equal(f.summary.volume, Math.round(sent.reduce((a, b) => a + b.volume, 0) * 100) / 100);
  // The backtest uses exactly the runner's trades (no second engine).
  const s = ORDER_FLOW_STRATEGIES[0];
  const bt = flowBacktest(s, FP), run = runFlowStrategy(s, FP);
  assert.ok(bt.status === "ok" && run.status === "ok");
  if (bt.status === "ok" && run.status === "ok") assert.deepEqual(bt.report.trades, run.trades);
});

test("end-to-end causality: a prefix of the trades gives the same footprint, delta, events, strategy entries and facts up to its end", () => {
  const cuts = [FP.bars[40].t0, FP.bars[90].t0];
  const full = { ds: deltaSeries(FP), fe: flowEvents(FP) };
  for (const cut of cuts) {
    const pre = footprintFromTrades(TR.filter((t) => t.p.exchangeTime! < cut), OPTS, Infinity);
    const done = pre.bars.filter((b) => b.t1 <= cut);
    assert.deepEqual(done, FP.bars.slice(0, done.length), "completed bars are identical");
    const ds = deltaSeries(pre);
    assert.deepEqual(ds.bars.slice(0, done.length), full.ds.bars.slice(0, done.length), "delta and CVD are identical");
    // Events are judged on completed bars with a trailing lookback; those on bars before the cut must match.
    const key = (e: { kind: string; rule: string; side: string; bar: number; t0: number }) => `${e.kind}|${e.rule}|${e.side}|${e.bar}|${e.t0}`;
    const fe = flowEvents(pre).events.filter((e) => e.bar < done.length - 1).map(key);
    assert.deepEqual(fe, full.fe.events.filter((e) => e.bar < done.length - 1).map(key), "flow events");
    for (const s of ORDER_FLOW_STRATEGIES) {
      const a = runFlowStrategy(s, pre), b = runFlowStrategy(s, FP);
      assert.ok(a.status === "ok" && b.status === "ok", s.id);
      if (a.status !== "ok" || b.status !== "ok") continue;
      const lastIdx = done.length - 2;
      // A position still open at the end of the prefix is reported as `open`, not as a trade.
      const entries = (r: typeof a) => [...r.trades, ...(r.open ? [r.open] : [])].filter((t) => t.entryIndex <= lastIdx).map((t) => `${t.side}@${t.entryIndex}`);
      assert.deepEqual(entries(a), entries(b), `${s.id}: entries before the cut`);
    }
    const f1 = microstructureFacts(microstructurePayload(pre)) as MicroFacts;
    const f2 = microstructureFacts(microstructurePayload(FP)) as MicroFacts;
    // Both payloads send at most 240 bars, so compare bars present in both by time.
    for (const nb of f1.notableBars) {
      const other = f2.notableBars.find((x) => x.time === nb.time);
      if (other && f1.summary.finalBars <= 240) assert.equal(other.deltaZ, nb.deltaZ, nb.time);
    }
  }
});

test("recording chain: recorder → file → import round-trips exactly; approximations stay flagged in every module", () => {
  const rec = new SnapshotRecorder({ format: RECORD_FORMAT, owner: 0, provider: "synthetic", entitlement: "user-broker-session", redistribution: "not-permitted", lttOffsetS: 0, startedAt: 0 }, 5000);
  for (const s of BK.snaps) rec.add(toLine({ type: "depth", depth: s }));
  for (const q of BK.quotes) rec.add(toLine({ type: "quote", quote: q }));
  const imp = parseRecording(rec.export());
  assert.ok(!("error" in imp), JSON.stringify(imp).slice(0, 200));
  if ("error" in imp) return;
  const depth = imp.depth.get("NSE:TEST")!, quotes = imp.quotes.get("NSE:TEST")!;
  assert.equal(depth.length, BK.snaps.length);
  assert.equal(quotes.length, BK.quotes.length);
  depth.forEach((d, i) => {
    assert.equal(d.p.receiptTime, BK.snaps[i].p.receiptTime);
    assert.deepEqual(d.bids.map((l) => [l.price, l.qty]), BK.snaps[i].bids.map((l) => [l.price, l.qty]));
    assert.deepEqual(d.asks.map((l) => [l.price, l.qty]), BK.snaps[i].asks.map((l) => [l.price, l.qty]));
  });
  quotes.forEach((q, i) => { assert.equal(q.ltp, BK.quotes[i].ltp); assert.equal(q.cumVolume, BK.quotes[i].cumVolume); });
  // Same results whether the analysis reads the original stream or the imported file.
  assert.deepEqual(analyzeOrderBook(depth, quotes).touch, analyzeOrderBook(BK.snaps, BK.quotes).touch);
  // Approximation flags propagate: footprint → tape → strategy → AI facts.
  const inf = inferFlowFromSnapshots(quotes);
  const afp = footprintFromIntervals(inf.intervals, { timeframeS: 60, tick: 0.05 }, Infinity);
  assert.equal(afp.basis, "snapshot-approximation");
  assert.equal(tapeFromIntervals(inf.intervals).kind, "interval");
  assert.equal(runFlowStrategy(ORDER_FLOW_STRATEGIES[0], afp).status, "unavailable", "strategies refuse approximations by default");
  const ok = runFlowStrategy(ORDER_FLOW_STRATEGIES[0], afp, { allowApproximate: true });
  assert.ok(ok.status === "ok" && ok.flow.approximate, "an opted-in run is labelled approximate");
  const pay = microstructurePayload(afp);
  assert.equal(pay.basis, "snapshot-approximation");
  const f = microstructureFacts(pay);
  assert.ok(!("insufficient" in f) && f.approximate, "the AI facts say approximate");
});

test("order-book chain: DOM, analysis, event study and the AI facts read the same engine output", () => {
  const a = analyzeOrderBook(BK.snaps, BK.quotes);
  BK.snaps.slice(0, 50).forEach((s, i) => {
    const ladder = domLadder(s, i ? BK.snaps[i - 1] : undefined);
    assert.equal(ladder.metrics.imbalance, a.series[i].imbalance, "DOM and analysis imbalance");
    assert.equal(ladder.metrics.imbalance, bookMetrics(s, s.levels).imbalance);
  });
  // The browser payload, validated and rebuilt on the server, reproduces the analysis exactly (last 600 snapshots).
  const pay = orderBookPayload(BK.snaps, BK.quotes);
  assert.equal(pay.snaps.length, BOOK_LIMITS.maxSnapshots);
  const v = validateBookInput(pay);
  assert.ok("input" in v, JSON.stringify(v));
  if (!("input" in v)) return;
  const tail = BK.snaps.slice(-BOOK_LIMITS.maxSnapshots), from = tail[0].p.receiptTime, to = tail[tail.length - 1].p.receiptTime;
  const qTail = BK.quotes.filter((q) => q.p.receiptTime >= from && q.p.receiptTime <= to);
  const rebuilt = bookEngineInput(v.input);
  const local = analyzeOrderBook(tail, qTail), server = analyzeOrderBook(rebuilt.snaps, rebuilt.quotes);
  assert.deepEqual(server.touch, local.touch);
  assert.deepEqual(server.withdrawn, local.withdrawn);
  assert.deepEqual(server.refills, local.refills);
  const f = bookFacts(v.input) as BookFacts;
  const st = liquidityEventStudy(tail, qTail, { horizonsS: DEFAULT_HORIZONS });
  assert.deepEqual(f.groups.map((g) => g.events), st.groups.map((g) => g.events));
  assert.equal(f.summary.withdrawnBid + f.summary.withdrawnAsk, local.withdrawn.length);
  assert.ok(f.summary.meanImbalance! > 0.1, "the fixture's bid side shows 1.4× the size");
  assert.equal(bookRuleReading(f).reading, "bid-heavy");
  assert.ok(JSON.stringify(pay).length < 600_000, "fits the route's body limit");
  // When quotes exceed their cap, the snapshots start where the kept quotes start (no snapshot without trading context).
  const dense = BK.quotes.flatMap((q) => [q, { ...q, p: { ...q.p, receiptTime: q.p.receiptTime + 0.5 } }, { ...q, p: { ...q.p, receiptTime: q.p.receiptTime + 0.7 } }, { ...q, p: { ...q.p, receiptTime: q.p.receiptTime + 0.9 } }, { ...q, p: { ...q.p, receiptTime: q.p.receiptTime + 0.95 } }, { ...q, p: { ...q.p, receiptTime: q.p.receiptTime + 0.99 } }]);
  const capped = orderBookPayload(BK.snaps, dense);
  assert.equal(capped.quotes.length, BOOK_LIMITS.maxQuotes);
  assert.ok(capped.snaps[0].t >= capped.quotes[0].t && capped.snaps.length < BOOK_LIMITS.maxSnapshots);
});

test("order-book AI: validation, grounding, participant claims, identical snapshot and preserved disagreement", async () => {
  const pay = orderBookPayload(BK.snaps, BK.quotes);
  const bad = (f: (x: typeof pay) => void) => { const x = structuredClone(pay); f(x); return validateBookInput(x); };
  const cases: [string, (x: typeof pay) => void, RegExp][] = [
    ["crossed book", (x) => { x.snaps[5].b[0][0] = x.snaps[5].a[0][0] + 1; }, /best bid must be below|best first/],
    ["time order", (x) => { x.snaps[7].t = x.snaps[6].t; }, /increasing time/],
    ["unsorted levels", (x) => { x.snaps[3].a.reverse(); }, /best first/],
    ["too many levels", (x) => { x.levels = 2; }, /more than 2/],
    ["bad quote", (x) => { x.quotes[0].ltp = -1; }, /quote 0/],
    ["too many snapshots", (x) => { x.snaps = Array.from({ length: BOOK_LIMITS.maxSnapshots + 1 }, (_, i) => ({ ...x.snaps[0], t: i })); }, /at most/],
  ];
  for (const [label, f, re] of cases) { const r = bad(f); assert.ok("error" in r && re.test(r.error), `${label}: ${JSON.stringify(r).slice(0, 160)}`); }
  const short = validateBookInput({ ...pay, snaps: pay.snaps.slice(0, 10), quotes: [] });
  assert.ok("input" in short && "insufficient" in bookFacts(short.input));

  const v = validateBookInput(pay) as { input: typeof pay };
  const F = bookFacts(v.input) as BookFacts, G = bookFactsForPrompt(F);
  assert.ok(!/confidence|probability"/i.test(JSON.stringify(XCHART_ORDERBOOK.schema)));
  assert.match(JSON.stringify(G), /not verified by TradestXPro/);
  const groupId = F.groups.find((g) => g.family === "withdrawn")?.id ?? F.groups[0].id;
  assert.ok(bookFactIds(F).has(groupId));
  const answer = (reading: BookAnswer["reading"], extra: Partial<BookAnswer> = {}): BookAnswer => ({
    reading, summary: `Mean displayed imbalance was ${F.summary.meanImbalance} over ${F.summary.twoSided} two-sided snapshots.`, evidence: ["summary"], observations: [{ text: `Bid side was heavy ${F.summary.bidHeavySharePct}% of the time.`, evidence: ["summary"] }], ...extra,
  });
  assert.deepEqual(bookProblems(answer("bid-heavy"), F, G), []);
  assert.match(bookProblems(answer("bid-heavy", { summary: "The withdrawn bids show spoofing by institutions." }), F, G).join(), /participant identity/);
  assert.deepEqual(bookProblems(answer("bid-heavy", { summary: "A withdrawn level is not evidence of spoofing." }), F, G), []);
  assert.match(bookProblems(answer("bid-heavy", { evidence: ["group-made-up"] }), F, G).join(), /unknown fact id/);
  assert.match(bookProblems(answer("bid-heavy", { summary: "The mean imbalance came with 7531.9 withdrawn shares." }), F, G).join(), /not in the verified facts/);

  const ok = (x: unknown) => ({ text: JSON.stringify(x), model: "m", inputTokens: 80, outputTokens: 40 });
  const member = (provider: ConsensusMember["provider"], script: ConstructorParameters<typeof MockProvider>[0]) => {
    const mock = new MockProvider(script);
    return { mock, m: { provider, model: `${provider}-model`, client: new AIClient({ providers: [mock], pricing: {}, sleep: async () => {}, retries: 0 }) } as ConsensusMember };
  };
  const a = member("anthropic", [ok(answer("bid-heavy"))]), b = member("openai", [ok(answer("balanced"))]), c = member("gemini", [ok(answer("bid-heavy"))]);
  const res = await orderBookConsensus([a.m, b.m, c.m], F, 3);
  assert.equal(new Set([a, b, c].map((x) => x.mock.calls[0].user)).size, 1, "identical rendered snapshot");
  assert.equal(res.promptId, "xchart.orderbook");
  assert.equal(res.reading.agreement, "majority");
  assert.deepEqual(res.reading.dissent, ["openai"]);
  assert.equal(res.rule.reading, "bid-heavy");
});

test("missing, empty and invalid input fail safely across the chain", () => {
  const empty = footprintFromTrades([], OPTS, Infinity);
  assert.equal(empty.bars.length, 0);
  assert.equal(deltaSeries(empty).bars.length, 0);
  assert.equal(flowEvents(empty).events.length, 0);
  assert.equal(runFlowStrategy(ORDER_FLOW_STRATEGIES[0], empty).status, "unavailable");
  assert.ok("error" in validateMicroInput({ ...microstructurePayload(empty) }), "no bars is refused");
  assert.equal(analyzeOrderBook([]).snapshots, 0);
  assert.equal(liquidityEventStudy([]).groups.every((g) => g.events === 0), true);
  assert.ok("error" in validateBookInput(orderBookPayload([], [])));
  assert.ok("error" in parseRecording("not a recording"));
  assert.ok("error" in validateMicroInput(null) && "error" in validateBookInput(null));
  // A one-sided book has no imbalance or mid and is not counted as two-sided.
  const one = BK.snaps.slice(0, 40).map((s) => ({ ...s, asks: [] }));
  const v = validateBookInput(orderBookPayload(one, []));
  assert.ok("input" in v && "insufficient" in bookFacts(v.input));
});

test("acceptance record: every Milestone 8 package is registered and has a row in the acceptance document", () => {
  const doc = readFileSync("docs/project/XCHART_MICROSTRUCTURE_ACCEPTANCE.md", "utf8");
  const reg = JSON.parse(readFileSync("docs/project/XCHART_IMPLEMENTATION_REGISTER.json", "utf8"));
  const items: { id: string; authorized?: boolean }[] = [];
  const walk = (x: unknown) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === "object") { const o = x as Record<string, unknown>; if (typeof o.id === "string" && /^B\.\d+$/.test(o.id)) items.push(o as { id: string }); Object.values(o).forEach(walk); } };
  walk(reg);
  for (let n = 33; n <= 50; n++) {
    const id = `B.${n}`;
    assert.ok(items.some((x) => x.id === id && x.authorized), `${id} authorised in the register`);
    assert.match(doc, new RegExp(`\\| ${id.replace(".", "\\.")} \\|`), `${id} has a row in the acceptance matrix`);
  }
  for (const word of ["Complete", "Partial", "Blocked"]) assert.match(doc, new RegExp(word));
});

test("order-book AI is wired: route branch, gated as before, explicit send in the DOM analysis view", () => {
  const route = readFileSync("app/api/intelligence/microstructure/route.ts", "utf8");
  assert.match(route, /kind === "orderbook"/);
  assert.match(route, /validateBookInput/);
  assert.match(route, /kind: "orderbook-ai"/);
  assert.ok(route.indexOf("requireFlag(\"MARKET_ANALYTICS\")") < route.indexOf("validateBookInput((body"), "the flag is checked first");
  const view = readFileSync("components/chart/pro/orderbook-view.tsx", "utf8");
  assert.match(view, /<BookConsensusView snaps=\{snaps\} quotes=\{quotes\} \/>/);
  const ui = readFileSync("components/chart/pro/micro-consensus.tsx", "utf8");
  assert.match(ui, /kind: "orderbook"/);
  assert.ok(!/useEffect/.test(ui), "nothing is sent automatically");
  assert.ok(!/from "@\/lib\/intelligence\/microstructure\/(consensus|orderbook-consensus)"/.test(ui.replace(/import type[^;]+;/g, "")), "the client imports only types from server modules");
});
