import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Provenance } from "../lib/intelligence/core/types.ts";
import type { Bar } from "../lib/intelligence/market-data/data.ts";
import { isEnabled } from "../lib/flags.ts";
import {
  CRYPTO_POLICY, cryptoGate, cryptoResearch, derivatives, liquidity, monthlyFromDaily, riskControls,
  type CryptoInput, type PerpTicker, type ProductSpec,
} from "../lib/intelligence/xi/crypto-research.ts";

const NOW = new Date("2026-12-24T06:00:00Z");
/** Synthetic fixtures, not market data. */
const ticker = (over: Partial<PerpTicker> = {}): PerpTicker => ({ symbol: "TESTUSD", mark: 1000, spotIndex: 999, fundingRatePct: 0.01, oiContracts: 5000, oiUsd: 1_000_000, oiChangeUsd6h: 50_000, turnoverUsd: 9e7, bid: 999.9, ask: 1000.1, high24: 1020, low24: 980, changePct24h: 1.5, timeMs: NOW.getTime() - 2000, ...over });
const spec: ProductSpec = { symbol: "TESTUSD", contractValue: 0.01, contractUnit: "TEST", initialMarginPct: 0.5, maintenanceMarginPct: 0.25, takerFeePct: 0.05, makerFeePct: 0.02, maxLeverage: 200 };
const prov = (over: Partial<Provenance> = {}): Provenance => ({ source: "test-feed", exchangeTime: new Date(NOW.getTime() - 2000).toISOString(), receivedAt: NOW.toISOString(), ageSeconds: 2, freshness: "delayed", entitlement: "public-api", missing: [], validation: "valid", ...over });
function bars(n: number, stepS: number, start: number, drift: number, end = NOW.getTime() / 1000 - stepS): Bar[] {
  const out: Bar[] = [];
  let c = start;
  for (let i = 0; i < n; i++) { const o = c; c = c * (1 + drift) + Math.sin(i / 4) * start * 0.004; out.push({ t: end - (n - 1 - i) * stepS, o, h: Math.max(o, c) * 1.004, l: Math.min(o, c) * 0.996, c, v: 100 }); }
  return out;
}

test("funding, basis and 6-hour positioning come from the ticker; funding per lot uses the contract value", () => {
  const h1 = bars(30, 3600, 950, 0.001);
  const d = derivatives(ticker(), spec, h1);
  assert.equal(d.fundingAnnualisedPct, Math.round(0.01 * 3 * 365 * 100) / 100);
  assert.equal(d.fundingPerLotPerDay, Math.round(1000 * 0.01 * 0.0001 * 3 * 1e6) / 1e6);
  assert.match(d.fundingNote, /Longs pay shorts/);
  assert.equal(d.basis, 1);
  assert.equal(d.oiChangePct6h, Math.round((50_000 / 950_000) * 10000) / 100);
  assert.equal(d.positioning!.label, (d.priceChangePct6h ?? 0) > 0 ? "long buildup" : "short buildup");
  assert.match(derivatives(ticker({ fundingRatePct: -0.02 }), spec, h1).fundingNote, /Shorts pay longs/);
  assert.equal(derivatives(ticker({ oiChangeUsd6h: null }), spec, h1).positioning, null);
  assert.equal(derivatives(ticker({ fundingRatePct: 0.010000000000000002 }), spec, h1).fundingRatePct, 0.01, "floating noise rounded");
});

test("liquidity reports the top-of-book spread in basis points", () => {
  assert.equal(liquidity(ticker()).spreadBps, 2);
  assert.equal(liquidity(ticker({ bid: null })).spreadBps, null);
  assert.match(liquidity(ticker({ bid: 990, ask: 1010 })).note, /Wide spread/);
});

test("risk controls cap leverage below the exchange's, and name funding, fees, 24-hour and custody risk", () => {
  const rc = riskControls(ticker(), spec, derivatives(ticker(), spec, []), 6).join(" ");
  assert.match(rc, new RegExp(`caps leverage at ${CRYPTO_POLICY.maxLeverage}×`));
  assert.match(rc, /allows up to 200×/);
  for (const w of [/Funding/, /taker 0.05%/, /24-hour market/, /custody/, /not securities regulated by SEBI/]) assert.match(rc, w);
});

test("monthly bars aggregate complete UTC months only", () => {
  const d = bars(120, 86400, 100, 0.001);
  const m = monthlyFromDaily(d, NOW);
  assert.ok(m.every((b) => new Date(b.t * 1000).toISOString().slice(0, 7) < "2026-12"));
  const nov = d.filter((b) => new Date(b.t * 1000).toISOString().startsWith("2026-11"));
  const mNov = m.find((b) => new Date(b.t * 1000).toISOString().startsWith("2026-11"))!;
  assert.deepEqual([mNov.o, mNov.c, mNov.h], [nov[0].o, nov.at(-1)!.c, Math.max(...nov.map((b) => b.h))]);
});

test("crypto levels need both the actionable and the crypto flags; the crypto flag is off by default", () => {
  assert.equal(isEnabled("CRYPTO_RECOMMENDATIONS", {}), false);
  assert.deepEqual(cryptoGate({ TXP_FLAG_ACTIONABLE_RECOMMENDATIONS: "1" }), { actionable: false, personalized: false });
  assert.deepEqual(cryptoGate({ TXP_FLAG_CRYPTO_RECOMMENDATIONS: "1" }), { actionable: false, personalized: false });
  assert.deepEqual(cryptoGate({ TXP_FLAG_ACTIONABLE_RECOMMENDATIONS: "1", TXP_FLAG_CRYPTO_RECOMMENDATIONS: "1", TXP_FLAG_PERSONALIZED_RECOMMENDATIONS: "1" }), { actionable: true, personalized: true });
  assert.match(readFileSync("lib/intelligence/xi/crypto-server.ts", "utf8"), /agentCryptoGate\(\)/);
  assert.match(readFileSync("lib/agent/owner-gate.ts", "utf8"), /actionable: g\.actionable && crypto/, "the owner switch does not bypass the crypto flag");
});

test("the research runs on the exchange data, with verified margin at the policy leverage, and withholds levels when gated", () => {
  const d1 = bars(400, 86400, 800, 0.001);
  const input: CryptoInput = {
    def: { asset: "ETH", name: "Test asset", perp: "TESTUSD", spotInr: null }, ticker: ticker({ mark: d1.at(-1)!.c, spotIndex: d1.at(-1)!.c }), spec, spotInr: null,
    frames: { "5m": bars(300, 300, 1000, 0.0002), "15m": bars(300, 900, 1000, 0.0003), "30m": bars(300, 1800, 1000, 0.0003), "1h": bars(300, 3600, 1000, 0.0005), "4h": bars(300, 14400, 900, 0.001), "1D": d1, "1W": bars(80, 7 * 86400, 500, 0.01), "1M": monthlyFromDaily(d1, NOW) },
    btcDaily: bars(200, 86400, 40000, 0.001), provenance: prov(),
  };
  const on = cryptoResearch("ETH", input, { actionable: true, personalized: true, constraints: { capital: 1e5, maxRiskPerTrade: 1e3 }, now: NOW });
  assert.equal(on.available, true);
  assert.equal(on.research!.opportunities.length, 3);
  const notional = input.ticker.mark * spec.contractValue;
  for (const o of on.research!.opportunities) {
    assert.equal(o.margin.verified, true);
    assert.equal(o.margin.perLot, Math.round((notional / CRYPTO_POLICY.maxLeverage) * 100) / 100, "the leverage cap, not the exchange minimum");
    assert.equal(o.contract?.currency, "USD");
  }
  assert.ok(on.correlationBtc && on.correlationBtc.n > 0);
  assert.match(on.regulatory, /do not authorise crypto services/);
  assert.ok(on.drivers.every((d) => d.status === "not-configured"));
  assert.ok(["liquidations", "flows", "onchain", "dominance", "sentiment"].every((id) => on.drivers.some((d) => d.id === id)));
  const off = cryptoResearch("ETH", input, { actionable: false, personalized: false, constraints: { capital: 1e5, maxRiskPerTrade: 1e3 }, now: NOW });
  for (const o of off.research!.opportunities) assert.deepEqual([o.entryTrigger, o.stop, o.targets.length, o.sizing], [null, null, 0, null]);
  const stale = cryptoResearch("ETH", { ...input, provenance: prov({ freshness: "stale", ageSeconds: 9000 }) }, { actionable: true, personalized: true, constraints: null, now: NOW });
  assert.ok(stale.verification.blocking.length > 0);
  assert.ok(stale.research!.opportunities.every((o) => o.status !== "qualified" && o.stop === null));
  const none = cryptoResearch("BTC", { unavailable: ["Delta Exchange public market data is unavailable: timeout."] }, { actionable: true, personalized: true, constraints: null, now: NOW });
  assert.deepEqual([none.available, none.price, none.research], [false, null, null]);
});
