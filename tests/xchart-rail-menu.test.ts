// Drawing-rail pop-out menus (B.02.7): placed from the button's on-screen rectangle so every group, including those
// low on the rail, opens fully inside the viewport beside its button (regression: menus opened below the screen edge).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { belowMenuPosition, railMenuPosition } from "../lib/xchart-pro/popover-position.ts";

const vp = { width: 1440, height: 900 };
const btn = (top: number, left = 244) => ({ left, right: left + 32, top, bottom: top + 32 });

test("upper buttons open downward from the button, lower buttons open upward, never past the viewport", () => {
  const up = railMenuPosition(btn(250), vp);
  assert.deepEqual(up, { left: 280, top: 250, maxHeight: 900 - 250 - 8 });
  const low = railMenuPosition(btn(820), vp);
  assert.equal(low.top, undefined);
  assert.equal(low.bottom, 900 - 852);
  assert.equal(low.maxHeight, 900 - 48 - 8);
  // Every rail position: the menu's available box lies inside the viewport.
  for (let y = 0; y <= 868; y += 17) {
    const p = railMenuPosition(btn(y), vp);
    const top = p.top ?? vp.height - p.bottom! - p.maxHeight;
    assert.ok(top >= 8 - 1e-9 && top + p.maxHeight <= vp.height - 8 + 1e-9, `button at ${y}`);
  }
});

test("menu sits beside the rail button and is pulled left on a narrow screen", () => {
  assert.equal(railMenuPosition(btn(100, 244), vp).left, 280, "next to the button, not at a fixed screen offset");
  assert.equal(railMenuPosition(btn(100, 300), { width: 390, height: 844 }).left, 390 - 288 - 8);
  assert.ok(railMenuPosition(btn(100), { width: 400, height: 200 }).maxHeight >= 120);
});

test("the drawing rail uses the computed placement, not a fixed offset without a top", () => {
  const src = readFileSync("components/chart/pro/workspace-ui.tsx", "utf8");
  assert.doesNotMatch(src, /className="fixed left-11 z-40/);
  assert.match(src, /useAnchoredMenu\(open !== null, ref, railMenuPosition, closeMenu\)/);
  assert.match(src, /anchorTo\(e\.currentTarget\)/);
  assert.match(src, /role="menu" aria-label=\{g\.label\} style=\{pos\}/);
});

test("top-bar menus open directly under their button, or above it when there is no room below", () => {
  const b = (left: number, top: number) => ({ left, right: left + 60, top, bottom: top + 28 });
  assert.deepEqual(belowMenuPosition(b(500, 40), vp), { left: 500, top: 72, maxHeight: 900 - 68 - 4 - 8 });
  const near = belowMenuPosition(b(1400, 40), vp);
  assert.equal(near.left, 1440 - 320 - 8, "pulled left at the right edge, still under the bar");
  const phone = belowMenuPosition(b(300, 60), { width: 390, height: 844 });
  assert.equal(phone.left, 390 - 320 - 8, "kept on a phone screen");
  assert.equal(phone.top, 92);
  const low = belowMenuPosition(b(200, 820), vp);
  assert.equal(low.top, undefined);
  assert.equal(low.bottom, 900 - 820 + 4);
});

test("the top menu bar and the Charts menu are anchored to their buttons", () => {
  const bar = readFileSync("components/chart/pro/workspace-ui.tsx", "utf8");
  const charts = readFileSync("components/chart/pro/charts-menu.tsx", "utf8");
  for (const src of [bar, charts]) {
    assert.match(src, /useAnchoredMenu\([^)]*belowMenuPosition/);
    assert.doesNotMatch(src, /fixed z-40 mt-1/, "no fixed menu without a computed top");
    assert.doesNotMatch(src, /max-sm:top-14/);
  }
  assert.match(bar, /role="menu" aria-label=\{m\.label\} style=\{pos\}/);
  assert.match(charts, /role="menu" aria-label="Charts" style=\{pos\}/);
});

test("the drawing rail is wider than the original 40px strip", () => {
  const src = readFileSync("components/chart/pro/workspace-ui.tsx", "utf8");
  assert.match(src, /aria-label="Drawing tools"[^>]*className="[^"]*\bw-14\b/);
});
