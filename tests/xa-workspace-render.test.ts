import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Regression guards for the workspace freeze and the pane-border drag (fix after XA.04).
const ws = readFileSync(new URL("../components/chart/suite/workspace.tsx", import.meta.url), "utf8");
const engine = readFileSync(new URL("../components/chart/engine.ts", import.meta.url), "utf8");

test("workspace analysis drawings use a view-only layer, not the user's drawing list", () => {
  // Re-writing the drawing list from an effect re-triggered itself on every render and starved the chart's redraws.
  assert.doesNotMatch(ws, /deleteAllUnlocked\(|addAll\(/);
  assert.match(ws, /autoDrawManager\(/);
  assert.match(ws, /extraLayers/);
});

test("workspace chart panes can be resized and the heights are kept", () => {
  assert.match(ws, /onPaneResize=\{setPaneSizes\}/);
  assert.match(ws, /paneSizes=\{paneSizes\}/);
  assert.match(ws, /txp\.suite\.panes\./);
});

test("pane borders: a wider grab band for touch and pen, and a visible grip", () => {
  assert.match(engine, /pointerType === "touch" \|\| pointerType === "pen" \? 16 : SEP_BAND_PX/);
  assert.ok(Number(/export const SEP_BAND_PX = (\d+);/.exec(engine)?.[1]) >= 6, "mouse band at least 6 px");
  assert.match(engine, /separatorAt\(p\.y, e\.pointerType\)/);
  assert.match(engine, /roundRect\?\.\(cx - 16/);
});
