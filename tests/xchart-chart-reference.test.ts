// Owner-only chart reference: complete coverage, honest verdicts, admin gating.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildChartReference, checkIndicator, syntheticBars, type BrowserAudit } from "../lib/xchart-pro/reference/chart-reference.ts";
import { DRAWING_GUIDE } from "../lib/xchart-pro/reference/drawing-guide.ts";
import { CHART_INDICATORS } from "../lib/ta/chart-catalog.ts";
import { AUTO_PATTERN_TYPES } from "../lib/xchart-pro/patterns/autodraw.ts";
import { ADVANCED_STUDIES, DRAWING_GROUPS, PATTERN_CATEGORIES, QUICK_TOOLBAR, TOP_MENUS, slotStatus } from "../lib/xchart-pro/workspace.ts";
import { RAIL_TOOL_IDS } from "../lib/xchart-pro/rail-tools.ts";
import type { IndicatorDef } from "../lib/ta/catalog.ts";

const noAudit = buildChartReference({ engineConfigured: false, audit: null });
const entries = (id: string) => noAudit.find((s) => s.id === id)!.entries;

test("every chart function is in the reference exactly once per place it appears", () => {
  const ind = new Set(entries("indicators").map((e) => e.id));
  for (const d of CHART_INDICATORS) assert.ok(ind.has(d.id), `indicator ${d.id}`);
  const pats = new Set(entries("patterns").map((e) => e.id));
  for (const t of AUTO_PATTERN_TYPES) assert.ok(pats.has(t.id), `pattern ${t.id}`);
  const slots = DRAWING_GROUPS.reduce((a, g) => a + g.tools.length, 0);
  assert.equal(entries("drawing").filter((e) => !e.group.endsWith("controls")).length, slots);
  const menus = entries("menus");
  const dynamic = (id: string) => (id === "patterns" ? PATTERN_CATEGORIES : id === "advanced-studies" ? ADVANCED_STUDIES : []);
  for (const m of TOP_MENUS) for (const it of m.items.length || dynamic(m.id).length ? m.items : [m]) assert.ok(menus.some((e) => e.id === `${m.id}:${it.id}`), `menu ${m.id}:${it.id}`);
  for (const x of PATTERN_CATEGORIES) assert.ok(menus.some((e) => e.id === `patterns:${x.id}`), `pattern category ${x.id}`);
  for (const x of ADVANCED_STUDIES) assert.ok(menus.some((e) => e.id === `advanced-studies:${x.id}`), `study ${x.id}`);
  for (const q of QUICK_TOOLBAR) assert.ok(menus.some((e) => e.id === `quick:${q.id}`), `quick ${q.id}`);
});

test("every drawing slot has a written guide and every entry explains purpose, effect, meaning and verdict", () => {
  for (const g of DRAWING_GROUPS) for (const s of g.tools) assert.ok(DRAWING_GUIDE[s.tool], `guide for ${s.tool}`);
  for (const s of noAudit) for (const e of s.entries) for (const k of ["purpose", "does", "means", "why", "evidence"] as const) assert.ok(e[k]?.trim(), `${e.id}.${k}`);
});

test("a planned rail slot is never reported as working, and engine patterns are not working without the engine", () => {
  for (const g of DRAWING_GROUPS)
    for (const s of g.tools)
      if (slotStatus(s, RAIL_TOOL_IDS).status === "planned") assert.equal(entries("drawing").find((e) => e.id === s.tool && e.group.endsWith(g.label))!.works, "no", s.tool);
  for (const e of entries("patterns").filter((x) => AUTO_PATTERN_TYPES.find((t) => t.id === x.id)!.needs.includes("engine"))) assert.equal(e.works, "no", e.id);
  const withEngine = buildChartReference({ engineConfigured: true, audit: null }).find((s) => s.id === "patterns")!.entries;
  assert.ok(withEngine.some((e) => e.works === "yes"));
});

test("without a browser audit, manual tools are not claimed as working", () => {
  for (const e of entries("drawing").filter((x) => !x.id.startsWith("auto-") && x.id !== "cursor" && !x.group.endsWith("controls") && x.works !== "no")) assert.equal(e.works, "partial", e.id);
  for (const e of entries("menus").filter((x) => !x.group.startsWith("Right") && !x.group.startsWith("Bottom"))) assert.notEqual(e.works, "yes", e.id);
});

test("a browser-audit result is what turns a manual tool into a yes, and a no-change stays partial", () => {
  const audit: BrowserAudit = { generatedAt: "2026-12-20T00:00:00Z", symbol: "TEST", viewport: "1440x900", data: "synthetic", errors: [], indicators: [], menus: [], quick: [],
    drawing: [{ id: "rectangle", label: "Rectangle", group: "Geometric shapes", result: "works", detail: "2 point(s) clicked; canvas changed" }, { id: "ellipse", label: "Ellipse", group: "Geometric shapes", result: "no-change", detail: "canvas unchanged" }] };
  const d = buildChartReference({ engineConfigured: false, audit }).find((s) => s.id === "drawing")!.entries;
  assert.equal(d.find((e) => e.id === "rectangle")!.works, "yes");
  assert.equal(d.find((e) => e.id === "ellipse")!.works, "partial");
});

test("the indicator check catches look-ahead and failures instead of passing them", () => {
  const bars = syntheticBars(200);
  const base: Omit<IndicatorDef, "id" | "compute"> = { name: "t", short: "T", pane: "separate", category: "Trend", params: [] };
  const leaky: IndicatorDef = { ...base, id: "leaky", compute: (b) => [{ key: "x", label: "x", color: "#fff", values: b.map((_, i) => b[Math.min(b.length - 1, i + 3)].c) }] };
  const broken: IndicatorDef = { ...base, id: "broken", compute: () => { throw new Error("boom"); } };
  const empty: IndicatorDef = { ...base, id: "empty", compute: (b) => [{ key: "x", label: "x", color: "#fff", values: b.map(() => NaN) }] };
  const nanTail: IndicatorDef = { ...base, id: "nan-tail", compute: (b) => [{ key: "x", label: "x", color: "#fff", values: b.map((_, i) => b[i + 3]?.c ?? NaN) }] };
  const fine: IndicatorDef = { ...base, id: "fine", compute: (b) => [{ key: "x", label: "x", color: "#fff", values: b.map((x) => x.c) }] };
  assert.equal(checkIndicator(leaky, bars).works, "partial");
  assert.equal(checkIndicator(broken, bars).works, "no");
  assert.equal(checkIndicator(empty, bars).works, "no");
  assert.equal(checkIndicator(nanTail, bars).works, "partial", "a future-reading value that is missing without the later bars is look-ahead");
  assert.equal(checkIndicator(fine, bars).works, "yes");
});

test("illustrations are labelled synthetic and pattern examples come from the engine's detectors on synthetic bars", () => {
  const json = JSON.parse(readFileSync("lib/xchart-pro/reference/pattern-examples.json", "utf8"));
  assert.match(json.note, /SYNTHETIC/);
  assert.ok(Object.keys(json.examples).every((k) => AUTO_PATTERN_TYPES.some((t) => t.id === k)), "examples only for real pattern types");
  const view = readFileSync("components/admin/chart-reference.tsx", "utf8");
  assert.match(view, /Synthetic data, not a real symbol/);
});

test("the page is admin only, unindexed, and the chart and the reference share one tool list", () => {
  const page = readFileSync("app/(terminal)/admin/chart-reference/page.tsx", "utf8");
  assert.match(page, /if \(!isAdmin\(await getSessionUser\(\)\)\) notFound\(\);/);
  assert.match(page, /robots: \{ index: false, follow: false \}/);
  const term = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  assert.match(term, /from "@\/lib\/xchart-pro\/rail-tools"/);
  assert.doesNotMatch(term, /new Set\(\["xframe", "xsmartzones"/, "the overlay list lives in rail-tools only");
});

test("an item whose data source answered unavailable is partial, not working, even when its panel opened", () => {
  const q = QUICK_TOOLBAR.find((x) => x.label === "DOM")!;
  const base = { generatedAt: "2026-12-20T00:00:00Z", symbol: "TEST", viewport: "1440x900", data: "synthetic", errors: [], drawing: [], indicators: [], menus: [] };
  const row = { id: q.label, label: q.label, result: "works" as const, detail: "opens a panel" };
  const verdict = (audit: BrowserAudit) => buildChartReference({ engineConfigured: false, audit }).find((s) => s.id === "menus")!.entries.find((e) => e.id === `quick:${q.id}`)!;
  const empty = verdict({ ...base, quick: [{ ...row, unavailable: ["/api/charts/depth"] }] });
  assert.equal(empty.works, "partial");
  assert.match(empty.why, /answered "unavailable" \(\/api\/charts\/depth\)/);
  const m = TOP_MENUS.find((x) => x.items.some((i) => i.status === "active"))!;
  const it = m.items.find((i) => i.status === "active")!;
  const menuVerdict = (unavailable?: string[]) => buildChartReference({ engineConfigured: false, audit: { ...base, quick: [], menus: [{ id: "x", label: it.label, group: m.label, result: "works", detail: "opens a panel", ...(unavailable ? { unavailable } : {}) }] } })
    .find((s) => s.id === "menus")!.entries.find((e) => e.id === `${m.id}:${it.id}`)!.works;
  assert.equal(menuVerdict(), "yes");
  assert.equal(menuVerdict(["/api/charts/depth"]), "partial");
});

test("admins reach the reference from the menu and the /admin hub; both stay admin-only", () => {
  const nav = readFileSync("components/terminal-nav.tsx", "utf8");
  for (const href of ["/admin", "/admin/chart-reference", "/admin/readiness", "/admin/waitlist"]) assert.ok(nav.includes(`href: "${href}"`), `menu links ${href}`);
  assert.match(nav, /const groups = admin \? \[\.\.\.GROUPS, \.\.\.ADMIN_GROUPS\] : GROUPS;/, "admin links only for admins");
  const hub = readFileSync("app/(terminal)/admin/page.tsx", "utf8");
  assert.match(hub, /if \(!isAdmin\(await getSessionUser\(\)\)\) notFound\(\);/);
  assert.match(hub, /href: "\/admin\/chart-reference"/);
  assert.match(hub, /robots: \{ index: false, follow: false \}/);
});
