import test from "node:test";
import assert from "node:assert/strict";
import type { Provenance } from "../lib/intelligence/core/types.ts";
import type { Bar } from "../lib/intelligence/market-data/data.ts";
import type { AssetContract } from "../lib/intelligence/xi/asset-core.ts";
import { currencyStrength, executionPermission, forexResearch, PAIRS, type ForexFeed } from "../lib/intelligence/xi/forex-research.ts";
import { sourceGap } from "../lib/intelligence/xi/asset-core.ts";

const NOW = new Date("2026-12-24T06:00:00Z");
const prov = (over: Partial<Provenance> = {}): Provenance => ({ source: "test-feed", exchangeTime: "2026-12-23T10:00:00.000Z", receivedAt: NOW.toISOString(), ageSeconds: 72000, freshness: "eod", entitlement: "licensed-feed", missing: [], validation: "valid", ...over });
/** Synthetic fixtures, not market data. */
function bars(n: number, stepS: number, start: number, drift: number): Bar[] {
  const out: Bar[] = [];
  let c = start;
  const t0 = Date.parse("2026-12-23T00:00:00Z") / 1000 - (n - 1) * stepS;
  for (let i = 0; i < n; i++) { const o = c; c = c * (1 + drift) + Math.sin(i / 3) * start * 0.001; out.push({ t: t0 + i * stepS, o, h: Math.max(o, c) * 1.001, l: Math.min(o, c) * 0.999, c, v: 5000 }); }
  return out;
}
const fut = (expiry: string, price: number, prevClose: number, oi: number, oiChange: number): AssetContract => ({ id: `TEST:FUT:USDINR:${expiry}`, symbol: `USDINR ${expiry}`, expiry, price, prevClose, oi, oiChange, volume: 9000, lot: 1000, unit: "USD", currency: "INR" });

test("execution eligibility: exchange-traded INR and cross pairs need review; international pairs are research only", () => {
  const inr = executionPermission("USDINR");
  assert.equal(inr.execution, "eligible-pending-review");
  assert.ok(inr.notes.some((n) => /RBI rules on underlying exposure/.test(n)));
  assert.ok(inr.notes.some((n) => /live execution is disabled/.test(n)));
  assert.equal(executionPermission("EURUSD").execution, "eligible-pending-review");
  assert.equal(executionPermission("EURUSD").notes.some((n) => /RBI/.test(n)), false);
  assert.equal(executionPermission("AUDUSD").execution, "not-permitted");
  assert.equal(executionPermission("XYZABC").execution, "not-permitted");
  assert.ok(PAIRS.filter((p) => p.kind === "inr").map((p) => p.pair).includes("USDINR"));
});

test("currency strength credits the base and debits the quote, averaged across pairs", () => {
  const up = bars(30, 86400, 100, 0.002), flat = bars(30, 86400, 100, 0);
  const s = currencyStrength([{ pair: "USDINR", bars: up }, { pair: "EURINR", bars: flat }, { pair: "EURUSD", bars: flat }], 20);
  const usd = s.find((x) => x.currency === "USD")!, inr = s.find((x) => x.currency === "INR")!;
  assert.ok(usd.strengthPct > 0 && inr.strengthPct < 0);
  assert.equal(usd.pairs, 2);
  assert.equal(s[0].currency, "USD", "strongest first");
  assert.deepEqual(currencyStrength([{ pair: "USDINR", bars: bars(5, 86400, 100, 0) }]), [], "too short a series is skipped");
});

test("without a CDS source the research reports the gap; international pairs say why", () => {
  assert.equal(sourceGap("forex").integrated.length, 0);
  const b = forexResearch("USDINR", { unavailable: ["No CDS source."] }, { actionable: true, personalized: true, constraints: null, now: NOW });
  assert.equal(b.available, false);
  assert.equal(b.research, null);
  assert.ok(b.drivers.every((d) => d.status === "not-configured"));
  assert.ok(["policy", "rates", "inflation", "growth", "calendar", "dxy"].every((id) => b.drivers.some((d) => d.id === id)));
});

test("with a feed: curve, implied forward premium, strength and opportunities that never qualify on end-of-day data", () => {
  const d1 = bars(300, 86400, 84, 0.0003);
  const last = d1.at(-1)!.c;
  const feed: ForexFeed = {
    source: "test-feed", provenance: prov(), contracts: [fut("2027-01-27", last, d1.at(-2)!.c, 900, 30), fut("2027-02-24", last * 1.004, d1.at(-2)!.c * 1.004, 100, 5)],
    frames: { "1D": d1, "1W": bars(200, 7 * 86400, 80, 0.001), "1M": bars(70, 31 * 86400, 70, 0.003) }, spot: { price: last * 0.998, source: "test-ref" }, margin: null,
    others: [{ pair: "EURINR", bars: bars(40, 86400, 90, 0) }],
  };
  const b = forexResearch("USDINR", feed, { actionable: true, personalized: true, constraints: null, now: NOW });
  assert.equal(b.available, true);
  assert.equal(b.research!.curve.shape, "contango");
  assert.equal(b.impliedForwardPremiumPct, b.research!.curve.rows[0].carryPct);
  assert.ok(b.impliedForwardPremiumPct! > 0);
  assert.ok(b.strength.some((s) => s.currency === "USD"));
  assert.ok(b.research!.opportunities.every((o) => o.status !== "qualified"));
  assert.ok(b.research!.opportunities.every((o) => o.risk.some((r) => /economic calendar/.test(r))));
  const off = forexResearch("USDINR", feed, { actionable: false, personalized: true, constraints: null, now: NOW });
  assert.ok(off.research!.opportunities.every((o) => o.entryTrigger === null && o.stop === null && o.targets.length === 0));
});
