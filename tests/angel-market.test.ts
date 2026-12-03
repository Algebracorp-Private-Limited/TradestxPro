import { test } from "node:test";
import assert from "node:assert/strict";
import { angelBatches, angelExpiry, angelTime, parseAngelGreeks, parseAngelQuotes } from "../lib/brokers/angel-format.ts";

test("angel: expiry and exchange-time formats", () => {
  assert.equal(angelExpiry("2026-12-30"), "30DEC2026");
  assert.equal(angelExpiry("2027-01-07"), "07JAN2027");
  assert.equal(angelTime("03-Dec-2026 15:29:59"), "2026-12-03T09:59:59.000Z", "IST → UTC");
  assert.equal(angelTime("garbage"), null);
  assert.equal(angelTime(null), null);
});

test("angel: quote batches hold at most 50 deduplicated tokens", () => {
  const nfo = Array.from({ length: 120 }, (_, i) => String(40000 + i));
  const b = angelBatches({ NSE: ["2885", "2885"], NFO: nfo });
  assert.equal(b.length, 3);
  assert.deepEqual(b.map((x) => Object.values(x).reduce((a, t) => a + t.length, 0)), [50, 50, 21]);
  assert.deepEqual(b[0].NSE, ["2885"], "duplicates removed");
});

test("angel: FULL quote rows and Greeks parse without inventing values", () => {
  const [q] = parseAngelQuotes([{
    exchange: "NFO", symbolToken: 43650, ltp: 120.5, open: 110, high: 130, low: 100, close: 115, netChange: 5.5, percentChange: 4.78,
    tradeVolume: 1200500, opnInterest: 5400000, exchFeedTime: "03-Dec-2026 15:29:59",
    depth: { buy: [{ price: 120.4, quantity: 750, orders: 3 }, { price: 0, quantity: 0, orders: 0 }], sell: [{ price: 120.6, quantity: 1500, orders: 5 }] },
  }]);
  assert.equal(q.symbolToken, "43650");
  assert.equal(q.ltp, 120.5);
  assert.equal(q.opnInterest, 5400000);
  assert.deepEqual(q.depth.buy, [{ price: 120.4, qty: 750, orders: 3 }], "empty levels dropped");
  const [q2] = parseAngelQuotes([{ exchange: "NSE", symbolToken: "1", ltp: "", depth: null }]);
  assert.equal(q2.ltp, null, "missing price stays null");
  const g = parseAngelGreeks([
    { strikePrice: "24000.000000", optionType: "CE", delta: "0.52", gamma: "0.0011", theta: "-12.3", vega: "15.1", impliedVolatility: "14.25" },
    { strikePrice: "bad", optionType: "PE" },
  ]);
  assert.equal(g.length, 1);
  assert.equal(g[0].strike, 24000);
  assert.ok(Math.abs(g[0].iv! - 0.1425) < 1e-12, "IV percent → decimal");
});
