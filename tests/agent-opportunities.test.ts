import { test } from "node:test";
import assert from "node:assert/strict";
import { bsGreeks, bsPrice } from "../lib/options/bs.ts";
import type { AgentChain, AgentLeg } from "../lib/agent/engine.ts";
import { tradeMath } from "../lib/agent/payoff.ts";
import { chunkLines, contractIdea, greekPnl, ideasDigest, IDEA_MIN_CONVICTION, digestIdeaKeys, ideaKeys, newIdeaRows, sendableIdeas, strategyConviction, strategyIdeas, withClaude } from "../lib/agent/opportunities.ts";
import type { Provenance } from "../lib/intelligence/core/types.ts";

const near = (a: number, b: number, eps: number) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const NOW = new Date("2026-12-02T05:00:00Z");
const EXPIRY = "2026-12-24";
const T = (Date.parse(`${EXPIRY}T10:00:00Z`) - NOW.getTime()) / (365 * 86400_000);

function leg(S: number, K: number, right: "CE" | "PE", sigma: number): AgentLeg {
  const i = { S, K, T, r: 0.065, sigma, right };
  const p = bsPrice(i);
  const g = bsGreeks(i);
  return { ltp: p, bid: p * 0.995, ask: p * 1.005, oi: 500_000, oiChange: 10_000, volume: 300_000, change: 0, iv: sigma, delta: g.delta, gamma: g.gamma, theta: g.theta, vega: g.vega };
}
function chain(S = 24000, step = 50): AgentChain {
  const rows = [];
  for (let k = S - 30 * step; k <= S + 30 * step; k += step) {
    const sig = 0.14 + 0.02 * Math.abs(Math.log(k / S)) * 10;
    rows.push({ strike: k, ce: leg(S, k, "CE", sig), pe: leg(S, k, "PE", sig) });
  }
  return { underlying: "NIFTY", expiry: EXPIRY, spot: S, lotSize: 75, rows };
}
const PROV: Provenance = { source: "broker:test", exchangeTime: NOW.toISOString(), receivedAt: NOW.toISOString(), ageSeconds: 0, freshness: "real-time", entitlement: "user-broker-session", missing: [], validation: "valid" };

test("greekPnl translates Greeks into rupees for a 1% move, a day and an IV point", () => {
  const g = greekPnl({ delta: 37.5, gamma: 0.075, theta: -900, vega: 1200 }, 24000, "per lot of 75", 3);
  // 1% of 24,000 = 240 points: delta 37.5 × 240 = ₹9,000; gamma ½ × 0.075 × 240² = ₹2,160.
  assert.equal(g.movePts, 240);
  assert.deepEqual(g.situations.map((s) => s.pnl), [9000 + 2160, -9000 + 2160, -2700, -2400]);
  assert.match(g.lines.find((l) => l.greek === "delta")!.rupees, /\+₹9,000 for a 1% \(240-point\) rise/);
  assert.match(g.lines.find((l) => l.greek === "theta")!.rupees, /−₹900 per day, about −₹2,700 over 3 days/);
  assert.match(g.lines.find((l) => l.greek === "vega")!.meaning, /IV drop/);
});

test("bullish and bearish strategy ideas are defined-risk, multi-leg and on the right side", () => {
  const ch = chain();
  const bull = strategyIdeas(ch, { kind: "index", prov: PROV, now: NOW, score: 70, directional: 90, style: "positional", maxRiskPerTrade: 1e12, capital: 1e12 });
  const bear = strategyIdeas(ch, { kind: "index", prov: PROV, now: NOW, score: -70, directional: 90, style: "positional", maxRiskPerTrade: 1e12, capital: 1e12 });
  assert.ok(bull.length > 0 && bear.length > 0);
  for (const [ideas, side] of [[bull, "bullish"], [bear, "bearish"]] as const) {
    const structures = new Set<string>();
    for (const s of ideas) {
      assert.equal(s.side, side);
      assert.ok(s.legs.length > 1, "multi-leg");
      assert.ok(s.maxLoss !== null && s.maxLoss < 0 && Number.isFinite(s.maxLoss), "defined, finite maximum loss");
      assert.ok(s.greekPnl, "Greeks in rupees");
      assert.ok(side === "bullish" ? s.greekPnl!.lines[0].value > 0 : s.greekPnl!.lines[0].value < 0, `${s.name} delta sign`);
      assert.equal(s.conviction, strategyConviction(90, s.rankScore));
      const key = s.legs.map((l) => `${l.side}${l.right}${l.ratio}`).join();
      assert.ok(!structures.has(`${s.name}|${key}`), "one idea per structure");
      structures.add(`${s.name}|${key}`);
    }
  }
  assert.deepEqual(strategyIdeas(ch, { kind: "index", prov: PROV, now: NOW, score: 0, directional: 90, style: "positional", maxRiskPerTrade: 1e12, capital: 1e12 }), []);
});

test("Claude's strategy review: TAKE averages with the rule conviction, WAIT or AVOID removes the idea", () => {
  const [s] = strategyIdeas(chain(), { kind: "index", prov: PROV, now: NOW, score: 70, directional: 90, style: "positional", maxRiskPerTrade: 1e12, capital: 1e12 });
  const review = { analysis: ["fits"], greeks_pnl: ["delta helps"], risks: ["max loss"], exit_plan: "book at 70% of max profit" };
  const take = withClaude(s, { verdict: "TAKE", confidence: 90, ...review });
  assert.equal(take.conviction, Math.round(0.5 * s.conviction + 45));
  assert.equal(take.source, "Claude + rules");
  assert.deepEqual(take.greeksView, ["delta helps"]);
  assert.equal(withClaude(s, { verdict: "WAIT", confidence: 95, ...review }).conviction, 0);
  assert.equal(withClaude(s, { verdict: "AVOID", confidence: 95, ...review }).conviction, 0);
});

test("contract ideas carry the option's Greeks per lot, in rupees", () => {
  const ch = chain();
  const row = ch.rows.find((r) => r.strike === 24000)!;
  const tm = tradeMath({ symbol: "NIFTY", spot: 24000, strike: 24000, right: "CE", premium: row.ce!.ltp!, iv: row.ce!.iv, expiry: EXPIRY, style: "positional", lotSize: 75, now: NOW });
  const c = contractIdea({ symbol: "NIFTY", style: "positional", right: "CE", strike: 24000, expiry: EXPIRY, lotSize: 75, premium: row.ce!.ltp!, stopLoss: 150, target1: 400, target2: 500, underlyingStop: 23800, conviction: 84, tradeMath: tm, claude: null });
  assert.equal(c.side, "bullish");
  near(c.greekPnl.lines[0].value, tm.greeks.delta * 75, 0.01);
  near(c.greekPnl.situations[0].pnl, tm.greeks.delta * 75 * 240 + 0.5 * tm.greeks.gamma * 75 * 240 * 240, 1);
  assert.equal(c.maxLossPerLot, tm.maxLoss);
  assert.equal(c.source, "rules");
  assert.ok(c.greeksView.length === 4, "rule explanations stand in when Claude has not reviewed it");
});

test("Telegram digest lists ideas by side and splits messages on line boundaries", () => {
  const [s] = strategyIdeas(chain(), { kind: "index", prov: PROV, now: NOW, score: -70, directional: 90, style: "positional", maxRiskPerTrade: 1e12, capital: 1e12 });
  const text = ideasDigest([{ ideas: { contract: null, strategies: [{ ...s, conviction: 86 }] } }, {}]).join("\n");
  assert.match(text, new RegExp(`Conviction ${IDEA_MIN_CONVICTION}\\+ ideas`));
  assert.match(text, /Bearish strategies/);
  assert.doesNotMatch(text, /Bullish strategies|Calls to buy/);
  assert.match(ideasDigest([])[0], /No call, put or strategy reached/);
  const lines = Array.from({ length: 200 }, (_, i) => `<b>line ${i}</b> ${"x".repeat(40)}`);
  const parts = chunkLines(lines, 1000);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 1000));
  assert.deepEqual(parts.join("\n").split("\n"), lines, "nothing lost or split");
});

test("past the intraday cutoff, intraday ideas are no longer sent; positional ones still are", () => {
  const rows = [
    { symbol: "A", style: "intraday" as const, ideas: { contract: null, strategies: [] } },
    { symbol: "B", style: "positional" as const, ideas: { contract: null, strategies: [] } },
    { symbol: "C", style: "positional" as const, error: "feed down", ideas: { contract: null, strategies: [] } },
    { symbol: "D", style: "intraday" as const },
  ];
  assert.deepEqual(sendableIdeas(rows, false).map((r) => r.symbol), ["A", "B"]);
  assert.deepEqual(sendableIdeas(rows, true).map((r) => r.symbol), ["B"]);
});

test("an idea already sent within the repeat window is not new (quiet mode stays quiet)", () => {
  const contract = { symbol: "NIFTY", style: "positional", right: "CE", strike: 24000, expiry: "2026-12-29" } as never;
  const strat = { symbol: "NIFTY", style: "positional", id: "bull-call-spread", expiry: "2026-12-29", legs: [{ side: "BUY", right: "CE", strike: 24000 }, { side: "SELL", right: "CE", strike: 24500 }] } as never;
  const row = { ideas: { contract, strategies: [strat] } };
  const keys = ideaKeys(row);
  assert.equal(keys.length, 2);
  const now = 1_000_000_000, hour = 3_600_000;
  assert.equal(newIdeaRows([row], {}, now, hour).length, 1, "never sent: new");
  assert.equal(newIdeaRows([row], Object.fromEntries(keys.map((k) => [k, now - 10 * 60_000])), now, hour).length, 0, "both sent 10 min ago: not new");
  assert.equal(newIdeaRows([row], { [keys[0]]: now - 10 * 60_000 }, now, hour).length, 1, "the strategy was never sent: new");
  assert.equal(newIdeaRows([row], Object.fromEntries(keys.map((k) => [k, now - 2 * hour])), now, hour).length, 1, "outside the window: new again");
});

test("only ideas the digest shows count as sent: at most 6 per side and kind, by conviction", () => {
  const mk = (i: number) => ({ ideas: { contract: { symbol: `S${i}`, style: "positional", side: "bullish", right: "CE", strike: 100 + i, expiry: "2026-12-29", conviction: 80 + i } as never, strategies: [] } });
  const rows = Array.from({ length: 8 }, (_, i) => mk(i));
  const keys = digestIdeaKeys(rows);
  assert.equal(keys.length, 6);
  assert.ok(!keys.some((k) => k.startsWith("S0|") || k.startsWith("S1|")), "the two lowest-conviction calls were not shown");
  assert.equal(ideasDigest(rows).filter((l) => l.startsWith("• ")).length, 6);
});
