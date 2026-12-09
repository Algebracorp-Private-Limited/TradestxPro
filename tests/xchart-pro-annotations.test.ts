/**
 * B.14 annotations, icons and emojis.
 * - Word wrap by hand and on random text: no line wider than the box, words kept in order, ellipsis when cut.
 * - Original icon set: every path parses with the fixed command subset and stays inside the 16 × 16 grid.
 * - Signpost attaches to the anchor bar's high or low (real bars); price note shows the anchor's price.
 * - Emoji validation; text is drawn with fillText only; style validation of the icon name.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { TOOL_REGISTRY, EXTENSION_TOOL_IDS } from "../lib/xchart-pro/registry.ts";
import { DRAWING_GROUPS } from "../lib/xchart-pro/workspace.ts";
import { EMOJI_PALETTE, ICONS, ICON_NAMES, NOTE_LINES, bubblePath, isEmoji, parseIconPath, wrapText } from "../lib/xchart-pro/tools/annotations.ts";
import { LIN, LOG, harness, pt, rng, texts, walk } from "./helpers/xchart-harness.ts";

const IDS = ["note", "price-note", "comment", "signpost", "flag", "icon", "emoji"];
const W6 = (s: string) => Array.from(s).length * 6; // the harness measures 6 px per character

test("inventory: seven B.14 annotation tools on the single engine, text editable", () => {
  for (const id of IDS) {
    assert.equal(TOOL_REGISTRY[id].category, "annotations", id);
    assert.equal(TOOL_REGISTRY[id].package, "B.14", id);
    assert.equal(TOOL_REGISTRY[id].editing.text, true, id);
    assert.ok(EXTENSION_TOOL_IDS.includes(id), id);
    assert.equal(TOOL_REGISTRY[id].anchors, id === "price-note" ? 2 : 1, id);
  }
  const slots = (g: string) => DRAWING_GROUPS.find((x) => x.id === g)!.tools.map((t) => t.tool);
  assert.ok(["note", "price-note", "comment", "signpost", "flag"].every((t) => slots("annotations").includes(t)));
  assert.deepEqual(slots("icons"), ["icon", "emoji"]);
});

test("word wrap by hand: greedy lines, explicit newlines, long words broken, ellipsis when cut", () => {
  assert.deepEqual(wrapText("aa bb cc dd", 30, 8, W6), ["aa bb", "cc dd"]); // "aa bb" = 30 px fits; "aa bb cc" = 48 does not
  assert.deepEqual(wrapText("one\ntwo three", 60, 8, W6), ["one", "two three"]);
  assert.deepEqual(wrapText("abcdefghijkl", 30, 8, W6), ["abcde", "fghij", "kl"]);
  assert.deepEqual(wrapText("", 30, 8, W6), [""]);
  const cut = wrapText("a b c d e f g h", 6, 3, W6);
  assert.equal(cut.length, 3);
  assert.ok(cut[2].endsWith("…"));
  assert.ok(W6(cut[2]) <= 6 || cut[2] === "…");
});

test("word wrap properties on random text: width respected, order kept, at most N lines", () => {
  const r = rng(11), alphabet = "abcdefghij";
  for (let trial = 0; trial < 300; trial++) {
    const words = Array.from({ length: 1 + Math.floor(r() * 40) }, () => Array.from({ length: 1 + Math.floor(r() * 14) }, () => alphabet[Math.floor(r() * 10)]).join(""));
    const width = 24 + Math.floor(r() * 200), lines = wrapText(words.join(" "), width, NOTE_LINES, W6);
    assert.ok(lines.length <= NOTE_LINES);
    assert.ok(lines.every((l) => W6(l) <= width), `width ${width}`);
    const joined = lines.join("").replace(/\s|…/g, ""), src = words.join("");
    if (!lines[lines.length - 1].endsWith("…")) assert.equal(joined, src, "all text kept when not cut");
    else assert.ok(src.startsWith(joined), "kept text is a prefix");
  }
});

test("original icon set: every path parses and stays inside the 16 × 16 grid; unknown commands are refused", () => {
  assert.ok(ICON_NAMES.length >= 20);
  for (const n of ICON_NAMES) {
    const cmds = parseIconPath(ICONS[n].path);
    assert.ok(cmds.length >= 2, n);
    assert.equal(cmds[0].op, "M", n);
    for (const c of cmds) for (const v of c.v) assert.ok(v >= 0 && v <= 16, `${n}: ${v}`);
  }
  assert.throws(() => parseIconPath("M1 1A2 2 0 0 1 3 3"));
  assert.throws(() => parseIconPath("M1"));
});

test("emoji: single pictographic graphemes accepted, text and markup refused", () => {
  for (const e of EMOJI_PALETTE) assert.ok(isEmoji(e), e);
  assert.ok(isEmoji("👍🏽"));
  assert.ok(isEmoji("👨‍💻"));
  assert.ok(isEmoji("🇮🇳"));
  for (const bad of ["", "a", "abc", "<b>", "🚀 go", "🚀🚀🚀🚀🚀🚀🚀🚀🚀"]) assert.equal(isEmoji(bad), false, bad);
});

test("rendering: notes, comments and price notes draw their text with fillText; price note shows the anchor price", () => {
  const bars = walk(120, 5);
  for (const g of [LIN, LOG]) {
    const h = harness(bars, g);
    h.m.add({ type: "note", points: [pt(20, 100)], text: "<script>alert(1)</script> breakout retest" });
    h.m.add({ type: "comment", points: [pt(40, 100)], text: "watch volume" });
    h.m.add({ type: "price-note", points: [pt(60, 104.25), pt(70, 110)], text: "resistance" });
    h.m.add({ type: "flag", points: [pt(80, 100)], text: "event" });
    const tx = texts(h.draw());
    assert.ok(tx.some((s) => s.includes("<script>alert(1)</script>")), "text drawn literally, never parsed");
    assert.ok(tx.includes("watch volume"));
    assert.ok(tx.includes("104.25") && tx.includes("resistance"), tx.join(" | "));
    assert.ok(tx.includes("event"));
  }
  // Bubble tail is the anchor.
  const pg = bubblePath({ x: 10, y: 10, w: 100, h: 30 }, { x: 24, y: 60 });
  assert.deepEqual(pg[4], { x: 24, y: 60 });
});

test("signpost attaches to the anchor bar's high (anchor above the midpoint) or low", () => {
  const bars = walk(80, 6);
  const b = bars[30], mid = (b.h + b.l) / 2;
  for (const [price, edge] of [[mid + 0.01, b.h], [mid - 0.01, b.l]] as const) {
    const h = harness(bars, LIN);
    h.m.add({ type: "signpost", points: [pt(30, price)], text: "earnings" });
    const calls = h.draw();
    const dot = calls.find((c) => c.k === "arc" && Math.abs((c.a[0] as number) - 180) < 1e-9)!;
    assert.ok(Math.abs((dot.a[1] as number) - LIN.py(edge)) < 1e-9, `post starts at ${edge}`);
    assert.ok(texts(calls).includes("earnings"));
  }
});

test("icon tool: chosen icon drawn; icon names validated; unknown names draw a placeholder", () => {
  const bars = walk(60, 1);
  const h = harness(bars, LIN);
  h.m.add({ type: "icon", points: [pt(10, 100)], style: { icon: "bolt" } });
  assert.ok(h.draw().some((c) => c.k === "fill"));
  assert.throws(() => h.m.add({ type: "icon", points: [pt(10, 100)], style: { icon: "<img>" } }), /icon name/);
  const h2 = harness(bars, LIN);
  h2.m.add({ type: "icon", points: [pt(10, 100)], style: { icon: "not-a-real-icon" } });
  const calls = h2.draw();
  assert.ok(calls.some((c) => c.k === "rect"), "placeholder");
  // Emoji tool falls back to the default for non-emoji text.
  const h3 = harness(bars, LIN);
  h3.m.add({ type: "emoji", points: [pt(10, 100)], text: "hello" });
  h3.m.add({ type: "emoji", points: [pt(20, 100)], text: "🐂" });
  const tx = texts(h3.draw());
  assert.deepEqual(tx, ["⭐", "🐂"]);
});
