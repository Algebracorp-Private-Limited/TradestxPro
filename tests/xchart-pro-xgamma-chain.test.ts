import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { contractGreeks, xgammaChain, XGAMMA_CHAIN_VERSION, CHAIN_KINDS, type ChainLegIn, type ChainRowOut } from "../lib/xchart-pro/gamma/chain.ts";
import { greekExposure, type GammaChain } from "../lib/xchart-pro/gamma/exposure.ts";
import { ADVANCED_STUDIES } from "../lib/xchart-pro/workspace.ts";

type RefCase = { K: number; T: number; sigma: number; right: "CE" | "PE"; delta: number; gamma: number; vega: number; vanna: number; charm: number };
const ref = JSON.parse(readFileSync(new URL("./fixtures/xgamma-chain-quantlib.json", import.meta.url), "utf8")) as { spot: number; r: number; cases: RefCase[] };

test("per-contract Greeks agree with QuantLib on a 78-contract chain (3, 30, 120 days; skewed smile)", () => {
  const S = ref.spot;
  // Errors scaled as in the Phase 4.1A derivatives validation: delta as is, gamma by 1/S, vega by S/100,
  // vanna by 1/100, charm by 1/365.
  const scale = { delta: 1, gamma: 1 / S, vega: S / 100, vanna: 1 / 100, charm: 1 / 365 } as const;
  const worst: Record<string, number> = {};
  for (const c of ref.cases) {
    const g = contractGreeks({ iv: c.sigma, oi: 1 }, c.K, c.right, S, c.T, ref.r);
    assert.ok(g && g.source === "model");
    for (const k of Object.keys(scale) as (keyof typeof scale)[]) worst[k] = Math.max(worst[k] ?? 0, Math.abs(g[k] - c[k]) / scale[k]);
  }
  assert.ok(worst.delta < 1e-9 && worst.gamma < 1e-9 && worst.vega < 1e-9, JSON.stringify(worst));
  assert.ok(worst.vanna < 1e-6 && worst.charm < 1e-6, JSON.stringify(worst)); // against finite differences
  // Broker Greeks are used (and marked) where supplied; vanna and charm stay modelled.
  const b = contractGreeks({ iv: 0.15, delta: 0.5, gamma: 0.0002, vega: 12, greeksSource: "broker" }, 24000, "CE", S, 30 / 365);
  assert.ok(b && b.source === "broker" && b.delta === 0.5 && Number.isFinite(b.vanna));
  assert.equal(contractGreeks({ oi: 10 }, 24000, "CE", S, 0.1), null, "no IV and no broker Greeks: no Greeks");
});

const valuation = Date.parse("2026-12-11T09:30:00Z") / 1000;
function chain(): { gamma: GammaChain; legs: { strike: number; ce: ChainLegIn | null; pe: ChainLegIn | null }[] } {
  const legs = [] as { strike: number; ce: ChainLegIn | null; pe: ChainLegIn | null }[];
  for (let k = 23000; k <= 25000; k += 250) {
    const iv = 0.13 + 0.9 * (k / 24000 - 1) ** 2;
    legs.push({
      strike: k,
      ce: { oi: 100_000 + (k - 23000) * 40, oiChange: 500, volume: 20_000, mid: Math.max(5, 24000 - k + 120), iv, ivSource: "model", greeksSource: "model" },
      pe: k === 25000 ? null : { oi: 180_000 - (k - 23000) * 50, oiChange: -300, volume: 15_000, ltp: Math.max(5, k - 24000 + 110), iv: k === 23000 ? null : iv, greeksSource: "model" },
    });
  }
  const gamma: GammaChain = {
    underlying: "NIFTY", expiry: "2026-12-29", spot: 24010, lotSize: 75, source: "eod", provider: "test", exchange: "NSE_FNO",
    exchangeTime: valuation, receiptTime: valuation, valuationTime: valuation,
    rows: legs.map((l) => ({ strike: l.strike, ce: l.ce && { oi: l.ce.oi!, gamma: null, iv: l.ce.iv ?? null, greeksSource: "model" }, pe: l.pe && { oi: l.pe.oi!, gamma: null, iv: l.pe.iv ?? null, greeksSource: "model" } })),
  };
  // gamma from the model so that B.42 (which skips a missing gamma) sees every contract with IV.
  for (const r of gamma.rows) for (const [leg, right] of [[r.ce, "CE"], [r.pe, "PE"]] as const) {
    if (leg && leg.iv) leg.gamma = contractGreeks({ iv: leg.iv }, r.strike, right, 24010, 18.6 / 365)!.gamma;
  }
  return { gamma, legs };
}

test("observed, derived and modelled columns are kept apart, and observed values pass through unchanged", () => {
  const input = chain();
  const r = xgammaChain(input);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(r.value.version, XGAMMA_CHAIN_VERSION);
  for (const row of r.value.rows) {
    const src = input.legs.find((l) => l.strike === row.strike)!;
    for (const [side, leg] of [[row.call, src.ce], [row.put, src.pe]] as const) {
      if (!leg) { assert.equal(side, null); continue; }
      assert.deepEqual(Object.keys(side!).sort(), ["derived", "modelled", "observed"]);
      assert.deepEqual(Object.keys(side!.observed).sort(), ["oi", "oiChange", "price", "volume"]);
      assert.equal(side!.observed.oi, leg.oi); assert.equal(side!.observed.volume, leg.volume); assert.equal(side!.observed.oiChange, leg.oiChange);
      assert.equal(side!.observed.price, leg.mid ?? leg.ltp);
      if (leg.iv) assert.equal(side!.derived.ivSource, "computed"); else { assert.equal(side!.derived.iv, null); assert.equal(side!.modelled, null); }
    }
  }
  assert.equal(r.value.greekSources.none, 1);
  assert.equal(r.value.rows.filter((x) => x.atm).length, 1);
  assert.equal(r.value.rows.find((x) => x.atm)!.strike, 24000);
  assert.ok(r.value.notes.some((n) => /does not show who is long or short/.test(n)));
});

test("per-strike exposure is the B.42/B.43 engine's, for every Greek and sign scenario; observed totals add up", () => {
  const input = chain();
  for (const sign of [{ assumption: "unsigned" as const }, { assumption: "customers-long-calls-short-puts" as const }]) {
    const r = xgammaChain(input, { sign });
    assert.ok(r.status === "ok");
    if (r.status !== "ok") return;
    for (const k of CHAIN_KINDS) {
      const e = greekExposure(input.gamma, k, sign);
      assert.ok(e.status === "ok");
      if (e.status !== "ok") continue;
      assert.equal(r.value.totals.exposure[k], e.value.result.total);
      for (const row of r.value.rows as ChainRowOut[]) {
        const v: number = e.value.result.byStrike.find((x) => x.strike === row.strike)!.value;
        assert.equal(row.exposure[k], v === 0 ? null : v);
      }
    }
    assert.ok(Math.abs(r.value.rows.reduce((a, x) => a + (x.gexShare ?? 0), 0) - 1) < 1e-9);
    if (sign.assumption !== "unsigned") assert.match(r.value.label, /assumption, not observed positions/);
  }
  const r = xgammaChain(input);
  assert.ok(r.status === "ok");
  if (r.status !== "ok") return;
  const o = r.value.totals.observed;
  assert.equal(o.callOi, input.legs.reduce((a, l) => a + (l.ce?.oi ?? 0), 0));
  assert.equal(o.putOi, input.legs.reduce((a, l) => a + (l.pe?.oi ?? 0), 0));
  assert.equal(o.pcrOi, o.putOi / o.callOi);
  assert.equal(o.topCallOi, 25000); assert.equal(o.topPutOi, 23000);
  assert.ok(o.maxPain !== null && o.maxPain >= 23000 && o.maxPain <= 25000);
});

test("unavailable without a spot, strikes or a live expiry; the menu entry is active", () => {
  const input = chain();
  assert.equal(xgammaChain({ ...input, gamma: { ...input.gamma, spot: null } }).status, "unavailable");
  assert.equal(xgammaChain({ ...input, legs: [] }).status, "unavailable");
  assert.equal(xgammaChain({ ...input, gamma: { ...input.gamma, valuationTime: Date.parse("2027-01-05T00:00:00Z") / 1000 } }).status, "unavailable");
  const item = ADVANCED_STUDIES.find((x) => x.id === "xgamma-chain")!;
  assert.equal(item.status, "active");
});
