/**
 * B.15 drawing management.
 * - Z-order on the engine: front/back/forward/backward, drawn order and hit order follow it, one undo step each,
 *   undo of a pure reorder still notifies listeners (persistence), keyboard shortcuts.
 * - Clipboard: round trip with fresh ids, ownership and alerts not copied, untrusted input validated, a warning when
 *   pasting onto another instrument; Ctrl+C / Ctrl+V hooks.
 * - Box zoom range, object-tree grouping, alert list, names.
 */
import test from "node:test";
import assert from "node:assert/strict";
import type { DrawingEvent } from "../lib/xchart-sdk/drawings/types.ts";
import { DrawingManager } from "../lib/xchart-sdk/drawings/manager.ts";
import { createDrawingHost } from "../lib/xchart-pro/drawing-host.ts";
import { EXTENSION_TOOL_IDS, PRO_TOOLS } from "../lib/xchart-pro/registry.ts";
import { fromDrawingData, validateInstance, type DrawingInstance, type InstrumentRef } from "../lib/xchart-pro/instance.ts";
import { DRAWING_CONTROLS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";
import { MAX_CLIP_ITEMS, alertRows, boxZoomRange, cleanName, fromClipboard, groupTree, toClipboard } from "../lib/xchart-pro/management.ts";
import { LIN, harness, pt, walk } from "./helpers/xchart-harness.ts";

const NIFTY: InstrumentRef = { exchange: "NSE", symbol: "NIFTY" };
const BANK: InstrumentRef = { exchange: "NSE", symbol: "BANKNIFTY" };
const key = (k: string, mod = true, shift = false) => ({ key: k, ctrlKey: mod, metaKey: false, shiftKey: shift }) as KeyboardEvent;

test("z-order: front/back/forward/backward change drawing and hit order; each is one undo step", () => {
  const bars = walk(100, 2);
  const h = harness(bars, LIN);
  const a = h.m.add({ type: "rectangle", points: [pt(10, 90), pt(40, 110)] }).id;
  const b = h.m.add({ type: "rectangle", points: [pt(20, 95), pt(50, 115)] }).id;
  const c = h.m.add({ type: "rectangle", points: [pt(30, 100), pt(60, 120)] }).id;
  assert.deepEqual(h.m.order(), [a, b, c]);
  // The overlap at bar 35, price 105 hits the top-most drawing.
  const hitAt = () => h.m.hitTest(35 * 6, LIN.py(105))?.id;
  assert.equal(hitAt(), c);
  assert.ok(h.m.reorder(a, "front"));
  assert.deepEqual(h.m.order(), [b, c, a]);
  assert.equal(hitAt(), a);
  assert.ok(h.m.reorder(a, "backward"));
  assert.deepEqual(h.m.order(), [b, a, c]);
  assert.ok(h.m.reorder(c, "back"));
  assert.deepEqual(h.m.order(), [c, b, a]);
  assert.equal(h.m.reorder(c, "back"), false, "already at the back");
  assert.ok(h.m.reorder(c, "forward"));
  assert.deepEqual(h.m.order(), [b, c, a]);
  // Serialisation follows the order (it becomes layerOrder when persisted).
  assert.deepEqual(h.m.serialize().map((d) => d.id), [b, c, a]);
  h.m.undo();
  assert.deepEqual(h.m.order(), [c, b, a]);
  h.m.undo();
  h.m.undo();
  h.m.undo();
  assert.deepEqual(h.m.order(), [a, b, c]);
  h.m.redo();
  assert.deepEqual(h.m.order(), [b, c, a]);
});

test("z-order: undo of a pure reorder notifies listeners; keyboard shortcuts reorder the selection", () => {
  const bars = walk(60, 3);
  const events: DrawingEvent[] = [];
  const geo = { xOfIndex: (i: number) => i * 6, getPlotWidth: () => 800, getPanes: () => [{ id: "main", top: 0, height: 500 }], priceToY: LIN.py, yToPrice: LIN.ip, requestRedraw() {} };
  const m = new DrawingManager(createDrawingHost({ engine: () => geo, bars: () => bars, fmt: String, timeLabel: String, emit: (e) => events.push(e) }));
  for (const id of EXTENSION_TOOL_IDS) m.registerTool(id, PRO_TOOLS[id]);
  const a = m.add({ type: "horizontal-line", points: [pt(5, 100)] }).id;
  const b = m.add({ type: "horizontal-line", points: [pt(5, 101)] }).id;
  m.reorder(a, "front");
  events.length = 0;
  m.undo();
  assert.deepEqual(m.order(), [a, b]);
  assert.ok(events.some((e) => e.type === "update"), "persistence is told about the order change");
  const del = m.delegate();
  m.select(a);
  assert.equal(del.key!(key("]")), true);
  assert.deepEqual(m.order(), [b, a]);
  assert.equal(del.key!(key("[", true, true)), true);
  assert.deepEqual(m.order(), [a, b]);
  // Copy/paste hooks.
  let copied = "", pasted = 0;
  m.onCopy = (id) => (copied = id);
  m.onPaste = () => (++pasted, true);
  assert.equal(del.key!(key("c")), true);
  assert.equal(copied, a);
  m.select(null);
  assert.equal(del.key!(key("c")), false, "nothing selected: copy not claimed");
  assert.equal(del.key!(key("v")), true);
  assert.equal(pasted, 1);
});

test("clipboard: round trip with fresh ids; anchors, style and text kept; ownership and alerts never copied", () => {
  const bars = walk(80, 4);
  const h = harness(bars, LIN);
  h.m.add({ type: "trendline", points: [pt(10, 100), pt(30, 110)], style: { color: "#ff0000", lineWidth: 3 } });
  h.m.add({ type: "note", points: [pt(40, 105)], text: "retest" });
  const data = h.m.serialize();
  const insts = data.map((d, i) => ({ ...fromDrawingData(d, i, { owner: "user-1", instrument: NIFTY, chartId: "c1", now: 1 }), name: `n${i}`, group: "plan", alert: { enabled: true, lastTime: 5 } }));
  const clip = toClipboard(data, insts, NIFTY, 1000);
  const text = JSON.stringify(clip);
  assert.ok(!text.includes("user-1") && !text.includes("lastTime") && !text.includes(data[0].id), "no owner, alert state or ids");
  const r = fromClipboard(text, NIFTY, (k) => `p-${k}`);
  assert.ok(!("error" in r));
  if ("error" in r) return;
  assert.equal(r.warning, undefined);
  assert.deepEqual(r.specs.map((s) => s.id), ["p-0", "p-1"]);
  assert.deepEqual(r.specs[0].points, data[0].points);
  assert.equal(r.specs[0].style!.color, "#ff0000");
  assert.equal(r.specs[1].text, "retest");
  assert.deepEqual(r.meta[0], { name: "n0", group: "plan" });
  // Pasting the specs into a chart works through the engine's validation.
  const h2 = harness(bars, LIN);
  h2.m.load(r.specs);
  assert.equal(h2.m.serialize().length, 2);
  // Another instrument: pasted unchanged, with a warning.
  const r2 = fromClipboard(text, BANK, (k) => `q-${k}`);
  assert.ok(!("error" in r2) && /Copied from NIFTY/.test(r2.warning ?? ""));
});

test("clipboard: untrusted input is validated (bad JSON, wrong format, oversized, invalid drawings, hostile names)", () => {
  const id = (k: number) => `x-${k}`;
  assert.deepEqual(fromClipboard("{", NIFTY, id), { error: "clipboard is not valid JSON" });
  assert.deepEqual(fromClipboard({ format: "other" }, NIFTY, id), { error: "nothing to paste" });
  assert.deepEqual(fromClipboard("x".repeat(200_001), NIFTY, id), { error: "clipboard larger than 200 kB" });
  const many = { format: "xchart-clipboard", version: 1, source: NIFTY, copiedAt: 0, items: Array.from({ length: MAX_CLIP_ITEMS + 1 }, () => ({ spec: { type: "horizontal-line", points: [pt(1, 1)] } })) };
  assert.ok("error" in fromClipboard(many, NIFTY, id));
  const mixed = {
    format: "xchart-clipboard", version: 1, source: NIFTY, copiedAt: 0,
    items: [
      { spec: { type: "horizontal-line", points: [pt(1, 100)] }, name: "ok\u0007\nname", group: "g".repeat(65), timeframes: ["5m", "bad tf"] },
      { spec: { type: "no-such-tool", points: [pt(1, 100)] } },
      { spec: { type: "trendline", points: [pt(1, 100)] } },
      { spec: { type: "horizontal-line", points: [pt(1, 100)], style: { color: "javascript:alert(1)" } } },
      { spec: { type: "horizontal-line", points: [pt(1, 100)], locked: true, visible: false } },
    ],
  };
  const r = fromClipboard(mixed, NIFTY, id);
  assert.ok(!("error" in r));
  if ("error" in r) return;
  assert.equal(r.specs.length, 2);
  assert.equal(r.rejected, 3);
  assert.deepEqual(r.meta[0], { name: "ok name" }, "control characters stripped, oversized group and invalid timeframes dropped");
  assert.equal(r.specs[1].locked, false);
  assert.equal(r.specs[1].visible, true);
});

test("box zoom range: normalised corners; too-small boxes refused", () => {
  assert.deepEqual(boxZoomRange({ index: 40, price: 110 }, { index: 10, price: 95 }), { from: 10, to: 40, lo: 95, hi: 110 });
  assert.equal(boxZoomRange({ index: 10, price: 100 }, { index: 12, price: 110 }), null, "under 3 bars");
  assert.equal(boxZoomRange({ index: 10, price: 100 }, { index: 30, price: 100.001 }), null, "flat");
  assert.equal(boxZoomRange({ index: 10, price: NaN }, { index: 30, price: 100 }), null);
  assert.ok(DRAWING_CONTROLS.find((c) => c.id === "box-zoom") && !("planned" in DRAWING_CONTROLS.find((c) => c.id === "box-zoom")!));
  assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes("drawing-alerts"));
});

test("object tree: top-most first, grouped drawings listed together at their top-most member's position", () => {
  const bars = walk(40, 1);
  const h = harness(bars, LIN);
  const ids = ["a", "b", "c", "d", "e"].map((x, k) => h.m.add({ id: x, type: "horizontal-line", points: [pt(1, 100 + k)] }).id);
  const insts = h.m.serialize().map((d, i) => ({ ...fromDrawingData(d, i, { owner: "u", instrument: NIFTY, chartId: "c" }), ...(d.id === "a" || d.id === "d" ? { group: "plan" } : {}) }));
  const rows = groupTree(h.m.serialize(), insts);
  assert.deepEqual(rows.map((r) => [r.group, r.items.map((d) => d.id)]), [[null, ["e"]], ["plan", ["d", "a"]], [null, ["c"]], [null, ["b"]]]);
  assert.equal(ids.length, 5);
});

test("alert list and names: enabled first, then most recent trigger; names cleaned and validated on instances", () => {
  const base = (id: string, alert?: DrawingInstance["alert"]): DrawingInstance => ({ schemaVersion: 2, id, tool: "trendline", owner: "u", instrument: NIFTY, chartId: "c", paneId: "main", points: [pt(1, 100), pt(5, 110)], style: {}, visible: true, locked: false, layerOrder: 0, createdAt: 1, modifiedAt: 1, ...(alert ? { alert } : {}) });
  const rows = alertRows([base("x"), base("off", { enabled: false, lastTime: 900 }), base("old", { enabled: true, lastTime: 100 }), base("new", { enabled: true, lastTime: 500 }), base("never", { enabled: true })]);
  assert.deepEqual(rows.map((r) => r.id), ["new", "old", "never", "off"]);
  assert.equal(cleanName("  Swing\thigh \u0000 "), "Swing high");
  assert.equal(cleanName("   "), undefined);
  assert.equal(cleanName("x".repeat(80))!.length, 64);
  assert.deepEqual(validateInstance({ ...base("n"), name: "Weekly pivot" }), []);
  assert.ok(validateInstance({ ...base("n"), name: "bad\u0001" }).includes("name invalid"));
  assert.ok(validateInstance({ ...base("n"), name: "y".repeat(65) }).includes("name invalid"));
  // fromDrawingData keeps the name across engine round trips.
  const d = { id: "n", type: "trendline", points: [pt(1, 100), pt(5, 110)], style: {}, locked: false, visible: true };
  assert.equal(fromDrawingData(d, 0, { owner: "u", instrument: NIFTY, chartId: "c" }, { ...base("n"), name: "Kept" }).name, "Kept");
});
