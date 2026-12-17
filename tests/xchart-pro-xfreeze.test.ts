import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_BARS, MAX_SNAPSHOTS, addToStore, canonicalJson, checkBundleShape, compareWithLive, computeStudies, freezeChart, parseBundles, relabel, sha256Hex, verifyBundle,
  type FreezeInput, type FrozenBundle,
} from "../lib/xchart-pro/freeze/xfreeze.ts";
import type { DrawingInstance } from "../lib/xchart-pro/instance.ts";
import type { Bar } from "../lib/ta/catalog.ts";
import { buildDerived, usableOnPriceAxis } from "../lib/xchart-pro/chart-types.ts";

// Synthetic, deterministic bars (test fixture, not market data).
const mk = (n: number, start = 1_700_000_000): Bar[] => Array.from({ length: n }, (_, i) => {
  const c = 100 + 10 * Math.sin(i / 7) + i * 0.05;
  return { t: start + i * 86400, o: c - 0.5, h: c + 1, l: c - 1, c, v: 1000 + (i % 13) * 10 };
});
const drawing = (id: string, price: number): DrawingInstance => ({
  schemaVersion: 2, id, tool: "horizontal-line", owner: "local", instrument: { exchange: "NSE", symbol: "TEST" }, chartId: "main", paneId: "price",
  points: [{ time: 1_700_000_000, price }], style: { color: "#000", width: 1 }, visible: true, locked: false, layerOrder: 0,
} as unknown as DrawingInstance);
const IND = [{ uid: "a", id: "sma", params: { length: 20 } }, { uid: "b", id: "rsi", params: { length: 14 } }];
const input = (bars: Bar[], over: Partial<FreezeInput> = {}): FreezeInput => ({
  exchange: "NSE", symbol: "TEST", timeframe: "1D", style: "candles", bars, source: "fixture", name: "Test", delayed: "EOD", intraday: false,
  indicators: IND, drawings: [drawing("d1", 101)], replay: false, modules: ["xvolume"], createdAt: 1_765_000_000_000, ...over,
});
const clone = (b: FrozenBundle) => JSON.parse(JSON.stringify(b)) as FrozenBundle;

test("canonical JSON and SHA-256 are standard and order-independent", async () => {
  assert.equal(await sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(canonicalJson({ b: 1, a: [1, NaN, undefined], c: undefined }), '{"a":[1,null,null],"b":1}');
  assert.equal(canonicalJson({ x: { z: 1, y: 2 } }), canonicalJson({ x: { y: 2, z: 1 } }));
});

test("a frozen snapshot is deterministic, deeply immutable and hashed; reopening reproduces every value", async () => {
  const bars = mk(300);
  const a = await freezeChart(input(bars)), b = await freezeChart(input(bars));
  assert.equal(a.hash, b.hash);
  assert.equal(a.id, a.hash.slice(0, 16));
  assert.equal(a.snapshot.id, a.id);
  assert.equal(a.snapshot.frozen, true);
  assert.equal(a.snapshot.asOf, bars[299].t);
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.bars[0]) && Object.isFrozen(a.studies[0].outputs[0]) && Object.isFrozen(a.snapshot.drawings[0]));
  assert.throws(() => { (a.bars[0] as { c: number }).c = 1; });
  // The frozen drawings are a copy: changing the caller's state afterwards cannot reach the snapshot.
  const src = input(bars);
  const c = await freezeChart(src);
  (src.drawings[0] as unknown as { text: string }).text = "edited later";
  assert.equal(c.snapshot.drawings[0].text, undefined);

  const v = await verifyBundle(a);
  assert.equal(v.ok, true);
  assert.ok(v.hashOk && v.checksumOk && !v.contract.length);
  assert.ok(v.studies.length >= 2 && v.studies.every((s) => s.status === "reproduced"));
  // Independent check: SMA(20) last value is the mean of the last 20 closes.
  const sma = a.studies.find((s) => s.id === "sma")!.outputs[0];
  const mean = bars.slice(-20).reduce((s, x) => s + x.c, 0) / 20;
  assert.ok(Math.abs(sma.last! - mean) < 1e-9 * mean);
  // A stored and re-parsed copy (as from localStorage or an exported file) still verifies.
  const back = parseBundles(JSON.parse(JSON.stringify([a])));
  assert.equal(back.bundles.length, 1);
  assert.equal((await verifyBundle(back.bundles[0])).ok, true);
});

test("tampering is detected; relabelling is not tampering", async () => {
  const a = await freezeChart(input(mk(200)));
  const t1 = clone(a); t1.bars[50].c += 0.01;
  const v1 = await verifyBundle(t1);
  assert.equal(v1.ok, false); assert.equal(v1.hashOk, false); assert.equal(v1.checksumOk, false);
  const t2 = clone(a); t2.studies[0].outputs[0].last = 1;
  assert.equal((await verifyBundle(t2)).hashOk, false);
  const t3 = clone(a); t3.snapshot.indicators[0].params.length = 50;
  assert.equal((await verifyBundle(t3)).hashOk, false);
  const t4 = clone(a); t4.studies[0].outputs[0].digest = "0".repeat(64);
  const v4 = await verifyBundle(t4);
  assert.equal(v4.hashOk, false);
  assert.equal(v4.studies.find((s) => s.uid === "a")!.status, "differs");
  const t5 = clone(a); t5.id = "ffffffffffffffff";
  assert.ok((await verifyBundle(t5)).structure.includes("id does not match the hash"));
  const r = relabel(a, { label: "Before results", note: "Support at 100" });
  assert.equal(r.hash, a.hash);
  assert.equal(r.meta.label, "Before results");
  assert.equal((await verifyBundle(r)).ok, true);
});

test("freezing in replay keeps only bars up to the cursor; live comparison is causal and reports revisions", async () => {
  const all = mk(260);
  const cut = all.slice(0, 200); // replay cursor at bar 199
  const f = await freezeChart(input(cut, { replay: true }));
  assert.equal(f.bars.length, 200);
  assert.equal(f.context.replay, true);
  // Values equal a computation on the cut series: nothing after the cursor reached the snapshot.
  const direct = await computeStudies(IND, cut, false);
  assert.deepEqual(f.studies.map((s) => s.outputs.map((o) => o.digest)), direct.map((s) => s.outputs.map((o) => o.digest)));
  const full = await computeStudies(IND, all, false);
  assert.notEqual(f.studies[0].outputs[0].last, full[0].outputs[0].last);

  const live = { exchange: "NSE", symbol: "TEST", timeframe: "1D", bars: all, indicators: IND, drawings: [drawing("d1", 101)] };
  const c = await compareWithLive(f, live);
  assert.equal(c.sameInstrument, true);
  assert.equal(c.sameData, true);
  assert.equal(c.matched, 200); assert.equal(c.missing, 0); assert.deepEqual(c.revised, []);
  assert.equal(c.newBars, 60);
  assert.ok(Math.abs(c.change! - (all[259].c - cut[199].c)) < 1e-12);
  // Live studies are computed only on bars up to asOf, so with unrevised data they match the frozen values exactly.
  assert.ok(c.studies.length >= 2 && c.studies.every((s) => s.diff === 0));
  assert.deepEqual(c.indicators, { added: [], removed: [] });
  assert.deepEqual(c.drawings, { added: 0, removed: 0, changed: 0 });

  // A revised bar (vendor correction) and a changed chart state.
  const revised = all.map((b, i) => (i === 150 ? { ...b, c: b.c + 2, h: b.h + 2 } : b));
  const c2 = await compareWithLive(f, { ...live, bars: revised, indicators: [IND[0], { uid: "x", id: "ema", params: { length: 9 } }], drawings: [drawing("d1", 105), drawing("d2", 99)] });
  assert.equal(c2.sameData, false);
  assert.deepEqual(c2.revised, [{ t: all[150].t, fields: ["h", "c"] }]);
  assert.ok(c2.studies.some((s) => s.diff !== 0));
  assert.deepEqual(c2.indicators.added, ["ema(length=9)"]);
  assert.deepEqual(c2.indicators.removed, ["rsi(length=14)"]);
  assert.deepEqual(c2.drawings, { added: 1, removed: 0, changed: 1 });

  // Two instances of the same indicator are kept apart by instance id, not by name.
  const two = [{ uid: "e20", id: "ema", params: { length: 20 } }, { uid: "e50", id: "ema", params: { length: 50 } }];
  const f2 = await freezeChart(input(cut, { indicators: two }));
  const c3 = await compareWithLive(f2, { ...live, indicators: two });
  for (const s of f2.studies) for (const o of s.outputs) assert.equal(c3.studies.find((x) => x.uid === s.uid && x.key === o.key)!.live, o.last);
  assert.notEqual(f2.studies[0].outputs[0].last, f2.studies[1].outputs[0].last);

  // Identical duplicates are counted, not collapsed.
  const dup = [{ uid: "p", id: "sma", params: { length: 20 } }, { uid: "q", id: "sma", params: { length: 20 } }];
  const fd = await freezeChart(input(cut, { indicators: dup }));
  assert.deepEqual((await compareWithLive(fd, { ...live, indicators: [dup[0]] })).indicators, { added: [], removed: ["sma(length=20)"] });
  assert.deepEqual((await compareWithLive(fd, { ...live, indicators: [...dup, { uid: "r", id: "sma", params: { length: 20 } }] })).indicators, { added: ["sma(length=20)"], removed: [] });
  assert.deepEqual((await compareWithLive(fd, { ...live, indicators: dup })).indicators, { added: [], removed: [] });

  const other = await compareWithLive(f, { ...live, symbol: "OTHER" });
  assert.equal(other.sameInstrument, false);
  assert.equal(other.change, null);
  assert.deepEqual(other.studies, []);
});

test("store limits, idempotence, input validation and long histories", async () => {
  await assert.rejects(freezeChart(input([])), /no bars/);
  const bad = mk(10); bad[5] = { ...bad[5], t: bad[4].t };
  await assert.rejects(freezeChart(input(bad)), /increasing/);
  const unk = await freezeChart(input(mk(50), { indicators: [{ uid: "u", id: "not-a-study", params: {} }] }));
  assert.match(unk.studies[0].error!, /catalogue/);

  const long = await freezeChart(input(mk(MAX_BARS + 25), { indicators: [IND[0]] }));
  assert.equal(long.bars.length, MAX_BARS);
  assert.equal(long.truncated, 25);
  assert.equal((await verifyBundle(long)).ok, true);

  const a = await freezeChart(input(mk(40), { indicators: [] }));
  let r = addToStore([], a);
  assert.ok(r.ok);
  const again = addToStore(r.ok ? r.list : [], a);
  assert.ok(again.ok && again.list.length === 1);
  const forged = { ...clone(a), hash: "f".repeat(64) } as FrozenBundle;
  assert.equal(addToStore([a], forged).ok, false);
  let list: FrozenBundle[] = [];
  for (let i = 0; i < MAX_SNAPSHOTS; i++) {
    r = addToStore(list, await freezeChart(input(mk(30), { indicators: [], createdAt: 1_765_000_000_000 + i })));
    assert.ok(r.ok); list = r.ok ? r.list : list;
  }
  const full = addToStore(list, await freezeChart(input(mk(30), { indicators: [], createdAt: 1 })));
  assert.equal(full.ok, false);
  assert.match(!full.ok ? full.error : "", /At most/);

  // A bundle with a valid hash but a broken contract is rejected on load, so it can never reach the list.
  const broken = clone(a) as unknown as { snapshot: { instrument: unknown } };
  broken.snapshot.instrument = null;
  const { hash: _h, id: _i, meta: _m, ...body } = broken as unknown as FrozenBundle;
  void _h; void _i; void _m;
  const forgedHash = await sha256Hex(canonicalJson({ ...body, snapshot: { ...body.snapshot, id: undefined } }));
  const rehashed = { ...broken, hash: forgedHash, id: forgedHash.slice(0, 16), snapshot: { ...broken.snapshot, id: forgedHash.slice(0, 16) } };
  const pb = parseBundles([rehashed]);
  assert.equal(pb.bundles.length, 0);
  assert.match(pb.rejected[0], /instrument/);
  // Malformed nested records (drawings, indicators, study outputs) are rejected even with a recomputed hash.
  const rehash = async (mut: (x: FrozenBundle) => void) => {
    const x = clone(a); mut(x);
    const { hash: _a, id: _b, meta: _c, ...rest } = x; void _a; void _b; void _c;
    const h = await sha256Hex(canonicalJson({ ...rest, snapshot: { ...rest.snapshot, id: undefined } }));
    return { ...x, hash: h, id: h.slice(0, 16), snapshot: { ...x.snapshot, id: h.slice(0, 16) } };
  };
  for (const [mut, re] of [
    [(x: FrozenBundle) => { (x.snapshot as unknown as { drawings: unknown[] }).drawings = [null]; }, /drawings/],
    [(x: FrozenBundle) => { (x.snapshot as unknown as { indicators: unknown[] }).indicators = [{ id: 5 }]; }, /indicators/],
    [(x: FrozenBundle) => { (x as unknown as { studies: unknown[] }).studies = [{ uid: "a" }]; }, /studies/],
  ] as const) {
    const x = await rehash(mut);
    const r = parseBundles([x]);
    assert.equal(r.bundles.length, 0);
    assert.ok(r.rejected.some((m) => re.test(m)) || checkBundleShape(x).some((m) => re.test(m)), String(re));
    assert.equal((await verifyBundle(x as FrozenBundle)).ok, false);
  }

  const p = parseBundles([{ schema: "nope" }, { ...clone(a), bars: [{ t: 1, o: "x" }] }, clone(a)]);
  assert.equal(p.bundles.length, 1);
  assert.equal(p.rejected.length, 2);
});

test("price-based chart types: studies run on the derived bars with the frozen chart settings, as PriceChart draws them", async () => {
  const bars = mk(300);
  const settings = { method: "fixed", size: 1.5 };
  const sma = [{ uid: "s", id: "sma", params: { length: 10 } }];
  const f = await freezeChart(input(bars, { style: "renko", typeSettings: settings, indicators: [...sma, { uid: "v", id: "volume", params: {} }] }));
  assert.equal(f.chartSettings!.size, 1.5);
  const d = buildDerived("renko", bars, f.chartSettings);
  assert.ok(d.ok);
  const direct = await computeStudies(sma, d.ok ? d.bars : [], false);
  assert.equal(f.studies[0].outputs[0].digest, direct[0].outputs[0].digest);
  const onCandles = await computeStudies(sma, bars, false);
  assert.notEqual(f.studies[0].outputs[0].last, onCandles[0].outputs[0].last);
  // Indicators PriceChart hides on a price axis are recorded as hidden, not computed on candles.
  assert.equal(usableOnPriceAxis("volume"), false);
  assert.match(f.studies[1].error!, /hidden on price-based/);
  assert.equal((await verifyBundle(f)).ok, true);
  // The brick size is part of the hashed content.
  const g = await freezeChart(input(bars, { style: "renko", typeSettings: { method: "fixed", size: 3 }, indicators: sma }));
  const h = await freezeChart(input(bars, { style: "renko", typeSettings: settings, indicators: sma }));
  assert.notEqual(g.hash, h.hash);
  const t = clone(h); (t.chartSettings as Record<string, unknown>).size = 3;
  assert.equal((await verifyBundle(t)).hashOk, false);
  // Time-based types keep no chart settings.
  assert.equal((await freezeChart(input(bars, { typeSettings: settings }))).chartSettings, null);
});

test("displayed values are read at the as-of bar, not at the end of a projected output", async () => {
  const bars = mk(150);
  const ich = [{ uid: "i", id: "ichimoku", params: {} }];
  const f = await freezeChart(input(bars, { indicators: ich }));
  const def = (await import("../lib/ta/chart-catalog.ts")).CHART_INDICATOR_BY_ID.ichimoku;
  const outs = def.compute(bars, (await import("../lib/ta/catalog.ts")).withDefaults(def, {}), { intraday: false });
  const projected = outs.find((o) => o.values.length > bars.length);
  assert.ok(projected, "fixture needs a projected output");
  const rec = f.studies[0].outputs.find((o) => o.key === projected!.key)!;
  const atAsOf = projected!.values[bars.length - 1];
  assert.ok(Number.isFinite(atAsOf));
  assert.ok(Math.abs(rec.last! - atAsOf) < 1e-9 * Math.abs(atAsOf));
  assert.equal(rec.n, projected!.values.length); // the projection stays in the hashed digest
  assert.equal(rec.tail.length, 20);
  assert.equal(rec.tail[19], projected!.values[bars.length - 1]);
  assert.equal((await verifyBundle(f)).ok, true);
});
