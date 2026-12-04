import { test } from "node:test";
import assert from "node:assert/strict";
import { bsGreeks, bsPrice } from "../lib/options/bs.ts";
import { buildPlan, type AgentChain, type AgentLeg, type Bar } from "../lib/agent/engine.ts";
import { analyseContractPure, buyPop, contractLevelsConsistent, exposure, verdictFor } from "../lib/agent/contract.ts";
import { chainMetrics } from "../lib/agent/engine.ts";

const NOW = new Date("2026-11-30T05:30:00Z"); // Monday 11:00 IST

function chain(spot = 25800): AgentChain {
  const T = 1.2 / 365;
  const rows = [];
  for (let i = -15; i <= 15; i++) {
    const k = 25800 + i * 50;
    const leg = (right: "CE" | "PE"): AgentLeg => {
      const iv = 0.13 + 0.9 * Math.log(k / spot) ** 2;
      const px = Math.max(0.05, bsPrice({ S: spot, K: k, T, r: 0.065, sigma: iv, right }));
      const g = bsGreeks({ S: spot, K: k, T, r: 0.065, sigma: iv, right });
      const centre = right === "CE" ? 26000 : 25600;
      const oi = 4e6 * Math.exp(-(((k - centre) / 300) ** 2));
      return { ltp: px, bid: px * 0.995, ask: px * 1.005, oi, oiChange: oi * 0.2, volume: oi * 3, change: right === "PE" ? -1 : 1, iv, ...g };
    };
    rows.push({ strike: k, ce: leg("CE"), pe: leg("PE") });
  }
  return { underlying: "NIFTY", expiry: "2026-12-01", spot, lotSize: 75, rows };
}
function bars(trend: "up" | "down", n = 60): Bar[] {
  const t0 = Date.parse("2026-11-30T03:45:00Z") / 1000;
  return Array.from({ length: n }, (_, i) => {
    const drift = (i - n + 1) * 1.6;
    const c = 25800 + (trend === "up" ? drift : -drift) + Math.sin(i * 1.7) * 9;
    return { t: t0 + i * 300 - 3600 * 24, o: c - 2, h: c + 6, l: c - 6, c, v: 0 };
  });
}

test("exposure: long CE and short PE are bullish; long PE and short CE are bearish", () => {
  assert.equal(exposure("CE", "BUY"), 1);
  assert.equal(exposure("PE", "SELL"), 1);
  assert.equal(exposure("PE", "BUY"), -1);
  assert.equal(exposure("CE", "SELL"), -1);
});

test("BUY levels for the engine's own pick match buildPlan exactly", () => {
  const ch = chain(), b = bars("up");
  const plan = buildPlan(ch, b, "intraday", NOW);
  assert.equal(plan.action, "BUY");
  const c = plan.contract!;
  const a = analyseContractPure(ch, b, "intraday", c.strike, c.right, "BUY", NOW, plan.biasScore);
  assert.equal(a.levels.stopLoss, plan.stopLoss);
  assert.equal(a.levels.target1, plan.target1);
  assert.equal(a.levels.target2, plan.target2);
  assert.equal(a.levels.underlyingStop, plan.underlyingStop);
  assert.equal(a.verdict, "FAVOURABLE");
  assert.ok(a.conviction > 0);
});

test("SELL levels: stop above the premium received, targets are 50% and 75% captured", () => {
  const ch = chain(), b = bars("down");
  const a = analyseContractPure(ch, b, "intraday", 25900, "CE", "SELL", NOW, -40);
  const L = a.levels;
  assert.ok(L.stopLoss >= L.entry * 1.3 - 0.01 && L.stopLoss <= L.entry * 2 + 0.01, `stop ${L.stopLoss} vs entry ${L.entry}`);
  assert.equal(L.target1, Math.round(L.entry * 0.5 * 100) / 100);
  assert.equal(L.target2, Math.round(L.entry * 0.25 * 100) / 100);
  assert.ok(L.underlyingStop > ch.spot, "a short call's spot stop is above spot");
  // Seller view: P&L curve and Greeks flipped, uncapped loss for a call.
  const buy = analyseContractPure(ch, b, "intraday", 25900, "CE", "BUY", NOW, -40);
  assert.equal(a.tradeMath.side, "SELL");
  assert.equal(a.tradeMath.maxLossText, "Unlimited");
  assert.ok(Math.abs(a.tradeMath.greeks.theta + buy.tradeMath.greeks.theta) < 1e-9 && a.tradeMath.greeks.theta > 0, "seller earns theta");
  assert.ok(a.tradeMath.greeks.gamma < 0, "seller is short gamma");
  assert.equal(a.tradeMath.curve[40].expiry, -buy.tradeMath.curve[40].expiry || 0);
  // Buyer and seller probabilities of profit add up to 100%.
  assert.ok(Math.abs(a.popPct! + buy.popPct! - 100) < 0.11, `${a.popPct} + ${buy.popPct}`);
  // A sold put has a capped (strike − premium) loss.
  const sp = analyseContractPure(ch, b, "intraday", 25700, "PE", "SELL", NOW, 40);
  assert.equal(sp.tradeMath.maxLossText, undefined);
  assert.equal(sp.tradeMath.maxLoss, Math.round((25700 - sp.levels.entry) * 75));
});

test("verdict: a bullish bias favours buying calls and selling puts, and is against buying puts", () => {
  const ch = chain(), m = chainMetrics(ch);
  const leg = ch.rows.find((r) => r.strike === 25800)!.ce!;
  assert.equal(verdictFor(40, "CE", "BUY", 25800, m, leg).verdict, "FAVOURABLE");
  assert.equal(verdictFor(40, "PE", "SELL", 25800, m, leg).verdict, "FAVOURABLE");
  const against = verdictFor(40, "PE", "BUY", 25800, m, leg);
  assert.equal(against.verdict, "UNFAVOURABLE");
  assert.equal(against.conviction, 0);
});

test("verdict: with no direction, selling beyond the OI wall is favourable; at the money it is neutral", () => {
  const ch = chain(), m = chainMetrics(ch); // resistance 26000, support 25600
  const leg = ch.rows.find((r) => r.strike === 26100)!.ce!;
  const beyond = verdictFor(5, "CE", "SELL", 26100, m, leg);
  assert.equal(beyond.verdict, "FAVOURABLE");
  assert.ok(beyond.conviction >= 40 && beyond.conviction <= 70);
  assert.equal(verdictFor(5, "CE", "SELL", 25800, m, leg).verdict, "NEUTRAL");
  assert.equal(verdictFor(5, "CE", "BUY", 25800, m, leg).verdict, "NEUTRAL");
});

test("buyPop: lognormal chance a buyer ends in profit at expiry; none without IV or time", () => {
  const p = buyPop(25800, 25800, "CE", 100, 0.13, "2026-12-01", NOW)!;
  assert.ok(p > 20 && p < 50, String(p));
  assert.equal(buyPop(25800, 25800, "CE", 100, null, "2026-12-01", NOW), null);
  assert.equal(buyPop(25800, 25800, "CE", 100, 0.13, "2026-11-01", NOW), null);
});

test("unknown or unpriced contracts are rejected with a clear message", () => {
  assert.throws(() => analyseContractPure(chain(), bars("up"), "intraday", 99999, "CE", "BUY", NOW), /not on the/);
});

test("Claude's levels must be ordered correctly for the side", () => {
  const buy = { stop_loss: 80, entry_low: 100, entry_high: 102, target1: 130, target2: 150 };
  assert.equal(contractLevelsConsistent(buy, "BUY"), true);
  assert.equal(contractLevelsConsistent(buy, "SELL"), false);
  const sell = { stop_loss: 140, entry_low: 100, entry_high: 103, target1: 50, target2: 25 };
  assert.equal(contractLevelsConsistent(sell, "SELL"), true);
  assert.equal(contractLevelsConsistent(sell, "BUY"), false);
  assert.equal(contractLevelsConsistent({ ...sell, target2: null }, "SELL"), false);
});

test("entry ranges never reach the stop, even for cheap options near expiry", () => {
  // A deep OTM call worth a few paise with a tiny delta and a large ATR (the reviewer's case).
  const ch = chain();
  // Volatile bars: ~80-point ranges, so the ATR is large (the reviewer had ATR 77.4).
  const b = bars("down").map((x) => ({ ...x, h: x.c + 40, l: x.c - 40 }));
  const row = ch.rows[ch.rows.length - 1]; // farthest OTM call
  row.ce = { ...row.ce!, ltp: 0.25, bid: 0.24, ask: 0.26, delta: 0.025, gamma: 0.00001 };
  const sell = analyseContractPure(ch, b, "positional", row.strike, "CE", "SELL", NOW, -40).levels;
  assert.ok(sell.entryHigh < sell.stopLoss, `sell range ${sell.entryLow}-${sell.entryHigh} vs stop ${sell.stopLoss}`);
  assert.ok(sell.entryLow <= sell.entryHigh);
  for (const strike of [25700, 25800, 25900]) for (const right of ["CE", "PE"] as const) {
    const buy = analyseContractPure(ch, b, "positional", strike, right, "BUY", NOW, 40).levels;
    assert.ok(buy.entryLow > buy.stopLoss, `buy range low ${buy.entryLow} vs stop ${buy.stopLoss}`);
    const s2 = analyseContractPure(ch, b, "positional", strike, right, "SELL", NOW, 40).levels;
    assert.ok(s2.entryHigh < s2.stopLoss);
  }
});
