import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Provenance } from "../lib/intelligence/core/types.ts";
import type { Bar } from "../lib/intelligence/market-data/data.ts";
import { atrPlan } from "../lib/intelligence/futures/analyze.ts";
import {
  assetOpportunity, curve, liveEnough, positionRows, realisedVol, returnsCorrelation, seasonality, sourceGap, technicalOnBars, withholdOpportunity,
  type AssetContract,
} from "../lib/intelligence/xi/asset-core.ts";
import { commodityResearch, COMMODITIES, type CommodityFeed } from "../lib/intelligence/xi/commodity-research.ts";
import type { MtfResult } from "../lib/intelligence/xi/mtf.ts";

const NOW = new Date("2026-12-24T06:00:00Z");
const prov = (over: Partial<Provenance> = {}): Provenance => ({ source: "test-feed", exchangeTime: "2026-12-24T05:59:00.000Z", receivedAt: NOW.toISOString(), ageSeconds: 60, freshness: "delayed", entitlement: "licensed-feed", missing: [], validation: "valid", ...over });
/** Synthetic fixtures, not market data. */
const fut = (expiry: string, price: number, prevClose: number, oi: number, oiChange: number): AssetContract => ({ id: `TEST:FUT:GOLD:${expiry}`, symbol: `GOLD ${expiry}`, expiry, price, prevClose, oi, oiChange, volume: 1000, lot: 100, unit: "grams", currency: "INR" });
function bars(n: number, stepS: number, start: number, drift: number): Bar[] {
  const out: Bar[] = [];
  let c = start;
  const t0 = Date.parse("2026-12-23T00:00:00Z") / 1000 - (n - 1) * stepS;
  for (let i = 0; i < n; i++) {
    const o = c; c = c * (1 + drift) + Math.sin(i / 3) * start * 0.002;
    out.push({ t: t0 + i * stepS, o, h: Math.max(o, c) * 1.003, l: Math.min(o, c) * 0.997, c, v: 1000 + (i % 7) * 50 });
  }
  return out;
}
const qualifiedMtf = (direction: "bullish" | "bearish"): MtfResult => ({
  profile: { horizon: "swing", label: "Swing", frames: [], fundamentals: false, note: "" }, frames: [],
  votes: [{ group: "trend", label: "Trend", tf: "1D", lean: direction, directional: true, supporting: [], contradicting: [], note: "" }],
  qualification: { status: "qualified", direction, evaluated: 6, supporting: ["trend"], opposing: [], neutral: [], unmet: [], summary: `Qualified ${direction}.` },
  classes: {} as MtfResult["classes"],
});

test("the futures curve reports carry per expiry and its shape; expired contracts drop out", () => {
  const c = curve([fut("2027-02-05", 1020, 1010, 100, 5), fut("2027-04-05", 1040, 1030, 50, 2), fut("2026-12-01", 990, 990, 1, 0)], 1000, NOW);
  assert.deepEqual(c.rows.map((r) => r.expiry), ["2027-02-05", "2027-04-05"]);
  assert.equal(c.shape, "contango");
  assert.equal(c.rows[0].basisPct, 2);
  assert.equal(c.rows[0].carryPct, Math.round(((2 * 365) / 43) * 100) / 100);
  assert.equal(c.rows[1].spreadPrev, 20);
  assert.equal(curve([fut("2027-02-05", 1040, 1, 1, 1), fut("2027-04-05", 1020, 1, 1, 1)], 1000, NOW).shape, "backwardation");
  assert.equal(curve([fut("2027-02-05", 1040, 1, 1, 1)], null, NOW).shape, "single");
  assert.equal(curve([], null, NOW).shape, "none");
});

test("positioning per contract, rollover share and the aggregate follow the XI.09 matrix", () => {
  const p = positionRows([fut("2027-04-05", 1040, 1030, 300, 40), fut("2027-02-05", 1020, 1030, 700, -100)]);
  assert.equal(p.rows[0].expiry, "2027-02-05", "nearest first");
  assert.equal(p.rows[0].positioning!.label, "long unwinding");
  assert.equal(p.rows[1].positioning!.label, "long buildup");
  assert.equal(p.rolloverPct, 30);
  assert.equal(p.aggregate!.label, "long unwinding");
});

test("seasonality needs enough years and averages complete calendar months only", () => {
  const short = seasonality(bars(400, 86400, 100, 0.001), NOW);
  assert.equal(short.available, false);
  assert.match(short.note, /needs 3 years/);
  const long = seasonality(bars(365 * 4, 86400, 100, 0.0005), NOW);
  assert.equal(long.available, true);
  assert.equal(long.months.length, 12);
  assert.ok(long.months.every((m) => m.n >= 3));
  assert.match(long.note, /describes past years only/);
  assert.equal(long.current?.month, 12);
});

test("realised volatility and correlation are computed on aligned dates, with a stability check", () => {
  assert.equal(realisedVol(bars(10, 86400, 100, 0)), null);
  assert.ok((realisedVol(bars(60, 86400, 100, 0.001)) ?? 0) > 0);
  const a = Array.from({ length: 80 }, (_, i) => ({ d: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), c: 100 + Math.sin(i) * 5 + i }));
  const same = returnsCorrelation(a, a.map((x) => ({ ...x, c: x.c * 2 })));
  assert.equal(same.corr, 1);
  assert.equal(same.stable, true);
  const gappy = returnsCorrelation(a, a.filter((_, i) => i % 2 === 0));
  assert.ok(gappy.n < 40, "only common dates are used");
  assert.equal(returnsCorrelation(a.slice(0, 10), a.slice(0, 10)).corr, null);
  assert.match(same.note, /not a permanent or predictive/);
});

test("an opportunity qualifies only on a qualified profile with live prices, and uses the futures engine's ATR plan", () => {
  const front = fut("2027-02-05", 1000, 990, 500, 20);
  const live = { ok: true, reason: "" };
  const o = assetOpportunity({ horizon: "swing", label: "Swing", holding: "10", mtf: qualifiedMtf("bullish"), front, atr: 10, live, positioning: { label: "long buildup", lean: "bullish" }, margin: null, constraints: { capital: 1e6, maxRiskPerTrade: 1e4 } });
  assert.equal(o.status, "qualified");
  assert.equal(o.side, "LONG");
  const p = atrPlan(1000, 10, "LONG");
  assert.equal(o.entryTrigger, p.entry);
  assert.equal(o.stop, p.stop);
  assert.deepEqual(o.targets.map((t) => t.price), [p.t1, p.t2]);
  assert.equal(o.perLot!.lossAtStop, Math.round(Math.abs(p.entry - p.stop) * 100 * 100) / 100);
  assert.equal(o.margin.verified, false);
  assert.ok(o.risk.some((r) => /not a guarantee against a larger loss/.test(r)));
  assert.equal(assetOpportunity({ horizon: "swing", label: "Swing", holding: "10", mtf: qualifiedMtf("bullish"), front, atr: 10, live: { ok: false, reason: "Prices are eod" }, positioning: null, margin: null, constraints: null }).status, "watch");
  const opposed = assetOpportunity({ horizon: "swing", label: "Swing", holding: "10", mtf: qualifiedMtf("bullish"), front, atr: 10, live, positioning: { label: "short buildup", lean: "bearish" }, margin: null, constraints: null });
  assert.equal(opposed.status, "watch");
  assert.ok(opposed.unmet.some((u) => /short buildup opposes a long/.test(u)));
  const verified = assetOpportunity({ horizon: "swing", label: "Swing", holding: "10", mtf: qualifiedMtf("bearish"), front, atr: 10, live, positioning: null, margin: { perLot: 55000, source: "broker:test" }, constraints: null });
  assert.equal(verified.side, "SHORT");
  assert.deepEqual([verified.margin.verified, verified.margin.perLot], [true, 55000]);
});

test("withholding removes levels and the narrative that restates them; sizing needs the personalised gate", () => {
  const o = assetOpportunity({ horizon: "swing", label: "Swing", holding: "10", mtf: qualifiedMtf("bullish"), front: fut("2027-02-05", 1000, 990, 500, 20), atr: 10, live: { ok: true, reason: "" }, positioning: null, margin: null, constraints: { capital: 1e6, maxRiskPerTrade: 1e4 } });
  const off = withholdOpportunity(o, false, [], true);
  assert.deepEqual([off.entryTrigger, off.entryZone, off.stop, off.targets.length, off.sizing, off.perLot!.lossAtStop], [null, null, null, 0, null, null]);
  for (const t of [off.thesis, ...off.reversal, ...off.unmet]) assert.doesNotMatch(t, /\d\.\d{2}\b|(?<![\d-])\d{3,}(?![\d-])/, `no level in "${t}"`);
  assert.equal(o.entryTrigger !== null, true, "the original is not modified");
  const blocked = withholdOpportunity(o, true, ["Stale data"], true);
  assert.equal(blocked.status, "not-qualified");
  assert.equal(blocked.stop, null);
  const impersonal = withholdOpportunity(o, true, [], false);
  assert.equal(impersonal.sizing, null);
  assert.notEqual(impersonal.stop, null);
});

test("live enough means real-time or recently delayed", () => {
  assert.equal(liveEnough(prov(), 300).ok, true);
  assert.equal(liveEnough(prov({ ageSeconds: 900 }), 300).ok, false);
  assert.equal(liveEnough(prov({ freshness: "eod" }), 300).ok, false);
  assert.equal(liveEnough(null, 300).ok, false);
});

test("without an MCX source the research reports the gap and estimates nothing", () => {
  const gap = sourceGap("commodities");
  assert.equal(gap.integrated.length, 0, "no provider calls MCX today");
  assert.ok(gap.gaps.some((g) => /MCX/.test(g)));
  const b = commodityResearch("GOLD", { unavailable: ["No MCX source."] }, { actionable: true, personalized: true, constraints: null, now: NOW });
  assert.equal(b.available, false);
  assert.deepEqual([b.price, b.curve, b.opportunities.length], [null, null, 0]);
  assert.ok(b.drivers.length > 0 && b.drivers.every((d) => d.status === "not-configured" && d.value === null));
  assert.deepEqual(COMMODITIES.slice(0, 8).map((c) => c.symbol), ["GOLD", "SILVER", "CRUDEOIL", "NATURALGAS", "COPPER", "ALUMINIUM", "ZINC", "LEAD"]);
  assert.ok(!/lot:\s*\d/.test(readFileSync("lib/intelligence/xi/commodity-research.ts", "utf8")), "lot sizes come from the instrument master, never hard-coded");
});

test("with a feed the research builds the curve, positioning, seasonality and gated opportunities", () => {
  const d1 = bars(365 * 4, 86400, 60000, 0.0004);
  const feed: CommodityFeed = {
    source: "test-feed", provenance: prov({ freshness: "eod", ageSeconds: 86400 }),
    contracts: [fut("2027-02-05", d1.at(-1)!.c, d1.at(-2)!.c, 800, 50), fut("2027-04-05", d1.at(-1)!.c * 1.01, d1.at(-2)!.c * 1.01, 200, 20)],
    frames: { "1D": d1, "1W": bars(260, 7 * 86400, 50000, 0.003), "1M": bars(70, 31 * 86400, 30000, 0.01), "1h": bars(300, 3600, 60000, 0.0001), "4h": bars(200, 14400, 60000, 0.0003) },
    spot: { price: d1.at(-1)!.c * 0.995, source: "test-spot" }, margin: null,
  };
  const on = commodityResearch("GOLD", feed, { actionable: true, personalized: true, constraints: null, now: NOW });
  assert.equal(on.available, true);
  assert.equal(on.curve!.shape, "contango");
  assert.equal(on.positioning!.rolloverPct, 20);
  assert.equal(on.seasonality!.available, true);
  assert.equal(on.opportunities.length, 2);
  assert.ok(on.opportunities.every((o) => o.status !== "qualified"), "end-of-day prices never qualify");
  const off = commodityResearch("GOLD", feed, { actionable: false, personalized: true, constraints: null, now: NOW });
  assert.ok(off.opportunities.every((o) => o.entryTrigger === null && o.stop === null && o.targets.length === 0));
  const t = technicalOnBars("swing", { "1D": d1 }, "test-feed");
  assert.match(t.frames.find((f) => f.tf === "1W")!.unavailable!, /no 1W bars/);
});
