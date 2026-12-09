/**
 * B.11 volume tools: fixed-range and anchored volume profiles (OHLCV approximation), anchored VWAP.
 * - Profile maths by hand, plus properties checked on random data: volume is conserved, the value area is a
 *   contiguous block holding ≥ 70% that contains the POC, and the result is unchanged by volume scaling.
 * - Rendering is checked on linear and log panes, and the tools refuse to draw when volume is missing.
 * - Anchored VWAP is checked to equal the B.05 VWAP channel ending at the last bar.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { TOOL_REGISTRY, EXTENSION_TOOL_IDS } from "../lib/xchart-pro/registry.ts";
import { DRAWING_GROUPS } from "../lib/xchart-pro/workspace.ts";
import { volumeProfile, type VPBar } from "../lib/xchart-pro/analytics/volume-profile.ts";
import { fitOn } from "../lib/xchart-pro/analytics/channel.ts";
import type { OBar } from "../lib/xchart-pro/analytics/core.ts";
import { GEOS, LIN, LOG, close, harness, polylines, pt, rng, texts, walk } from "./helpers/xchart-harness.ts";

const IDS = ["anchored-vwap", "fixed-range-profile", "anchored-profile"];

test("inventory: three volume tools on the single engine (one counted; two are documented presets)", () => {
  for (const id of IDS) {
    assert.equal(TOOL_REGISTRY[id].category, "volume", id);
    assert.equal(TOOL_REGISTRY[id].package, "B.11");
    assert.ok(EXTENSION_TOOL_IDS.includes(id));
    assert.ok(TOOL_REGISTRY[id].requires.includes("volume"));
  }
  assert.deepEqual(DRAWING_GROUPS.find((g) => g.id === "volume-tools")!.tools.map((t) => t.tool), IDS);
  assert.match(TOOL_REGISTRY["anchored-profile"].geometry, /not counted separately/);
  assert.match(TOOL_REGISTRY["anchored-vwap"].geometry, /not counted separately/);
});

test("profile by hand: uniform spread over each bar's range, POC, value area and up/down split", () => {
  // Range 100–110 in 10 rows of 1.
  const bars: VPBar[] = [
    { o: 100, h: 110, l: 100, c: 109, v: 1000 }, // 100 per row, up
    { o: 105, h: 106, l: 104, c: 104.5, v: 600 }, // rows 104–105 and 105–106 get 300 each, down
    { o: 103, h: 103, l: 103, c: 103, v: 50 }, // h = l: all to row 103–104, up (c ≥ o)
  ];
  const p = volumeProfile(bars, 10, 0.7)!;
  assert.equal(p.rows.length, 10);
  assert.deepEqual(p.rows.map((r) => Math.round(r.volume)), [100, 100, 100, 150, 400, 400, 100, 100, 100, 100]);
  close(p.total, 1650);
  close(p.rows[4].down, 300);
  close(p.rows[4].up, 100);
  close(p.rows[3].up, 150);
  // Ties at 400: the row nearer the midpoint (105) wins: row 4 (104–105, centre 104.5) and row 5 (105–106, centre
  // 105.5) are equally near, so the first (lower) one is kept.
  assert.equal(p.poc, 4);
  close(p.pocPrice, 104.5);
  // Value area ≥ 1155: 400 (row 4) + 400 (row 5, larger neighbour) = 800, + 150 (row 3) = 950, then every
  // further step is a 100 vs 100 tie, which goes to the lower row: row 2 = 1050, row 1 = 1150 (still < 1155),
  // row 0 = 1250.
  close(p.val, 100);
  close(p.vah, 106);
  close(p.valueAreaVolume, 1250);
});

test("profile properties on random bars: conservation, contiguous value area ≥ 70% containing the POC, scale invariance", () => {
  const r = rng(17);
  for (let trial = 0; trial < 200; trial++) {
    const n = 5 + Math.floor(r() * 60), bars: VPBar[] = [];
    let c = 100;
    for (let i = 0; i < n; i++) {
      const o = c;
      c = Math.max(1, o + (r() - 0.5) * 4);
      bars.push({ o, h: Math.max(o, c) + r() * 2, l: Math.min(o, c) - r() * 2, c, v: Math.round(r() * 5000) });
    }
    const rows = 3 + Math.floor(r() * 40), p = volumeProfile(bars, rows)!;
    const vol = bars.reduce((s, b) => s + (b.v as number), 0);
    close(p.total, vol, 1e-9);
    close(p.rows.reduce((s, x) => s + x.up + x.down, 0), vol, 1e-9);
    assert.ok(p.valueAreaVolume >= 0.7 * p.total - 1e-6);
    assert.ok(p.val <= p.rows[p.poc].lo + 1e-12 && p.vah >= p.rows[p.poc].hi - 1e-12);
    const inside = p.rows.filter((x) => x.lo >= p.val - 1e-9 && x.hi <= p.vah + 1e-9).reduce((s, x) => s + x.volume, 0);
    close(inside, p.valueAreaVolume, 1e-9);
    // POC is a maximum.
    assert.ok(p.rows.every((x) => x.volume <= p.rows[p.poc].volume + 1e-9));
    // Volume × 7: same rows, POC and value area.
    const q = volumeProfile(bars.map((b) => ({ ...b, v: (b.v as number) * 7 })), rows)!;
    assert.equal(q.poc, p.poc);
    close(q.vah, p.vah);
    close(q.val, p.val);
  }
});

test("profile rendering: rows, POC/VAH/VAL at their prices on linear and log panes; labelled as an approximation", () => {
  const bars = walk(120, 6);
  for (const g of [...GEOS]) {
    const h = harness(bars, g);
    h.m.add({ type: "fixed-range-profile", points: [pt(20, 100), pt(60, 100)], style: { period: 12 } });
    const calls = h.draw(), tx = texts(calls);
    const p = volumeProfile(bars.slice(20, 61), 12)!;
    assert.ok(tx.some((s) => s.startsWith("Volume profile (OHLCV approximation) · 41 bars · 12 rows · value area 70%")), tx.join(" | "));
    for (const [name, price] of [["POC", p.pocPrice], ["VAH", p.vah], ["VAL", p.val]] as const) {
      assert.ok(tx.includes(`${name} ${price.toFixed(2)}`), name);
      const line = polylines(calls, g).find((pl) => pl.length === 2 && Math.abs(pl[0][1] - price) < 1e-6 && Math.abs(pl[1][1] - price) < 1e-6);
      assert.ok(line, `${name} line at ${price}`);
      close(line[0][0], 20, 1e-6);
    }
    // Every filled row rectangle spans exactly its row's price band.
    const rects = calls.filter((c) => c.k === "rect" && (c.alpha ?? 1) < 1);
    assert.ok(rects.length >= p.rows.filter((r) => r.volume > 0).length);
    for (const rc of rects) {
      const y0 = rc.a[1] as number, hgt = rc.a[3] as number;
      const top = g.ip(y0);
      assert.ok(p.rows.some((r) => Math.abs(r.hi - top) < 1e-6), `row top ${top}`);
      assert.ok(hgt >= 1);
    }
  }
  // Anchored profile = fixed range from the anchor to the last bar.
  const h = harness(bars, LIN);
  h.m.add({ type: "anchored-profile", points: [pt(80, 100)] });
  const p = volumeProfile(bars.slice(80), 24)!;
  const tx = texts(h.draw());
  assert.ok(tx.includes(`POC ${p.pocPrice.toFixed(2)}`) && tx.some((s) => s.includes(`· ${bars.length - 80} bars ·`)), tx.join(" | "));
});

test("missing volume: the profile and anchored VWAP say so instead of drawing", () => {
  const bars = walk(80, 2).map((b, i) => (i % 3 ? { ...b, v: undefined } : b)) as OBar[];
  const h = harness(bars, LIN);
  h.m.add({ type: "fixed-range-profile", points: [pt(10, 100), pt(50, 100)] });
  h.m.add({ type: "anchored-vwap", points: [pt(10, 100)] });
  const tx = texts(h.draw()).join(" | ");
  assert.match(tx, /Volume profile unavailable: volume missing on 6\d% of bars/);
  assert.match(tx, /Unavailable: Volume is missing/);
});

test("anchored VWAP equals the B.05 VWAP channel ending at the last bar, on every pane", () => {
  const bars = walk(150, 8);
  const ch = fitOn("vwap", bars, 40, 149, { multiplier: 1 });
  assert.equal(ch.status, "ok");
  if (ch.status !== "ok") return;
  for (const g of [LIN, LOG]) {
    const h = harness(bars, g);
    h.m.add({ type: "anchored-vwap", points: [pt(40, bars[40].c)], style: { multiplier: 1 } });
    const calls = h.draw();
    const mid = polylines(calls, g).find((pl) => pl.length > 100 && pl.every(([i, p]) => Math.abs(p - ch.value.mid(i)) < 1e-6));
    assert.ok(mid, "VWAP line");
    close(mid[0][0], 40, 1e-9);
    close(mid[mid.length - 1][0], 149, 1e-9);
    assert.ok(texts(calls).some((t) => t.startsWith("anchored VWAP ±1σ")));
  }
});
