import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { MODULE_COLORS, SEMANTIC_COLORS, contrastRatio, semanticColor, tint } from "../lib/xchart-pro/tokens.ts";
import {
  ADVANCED_STUDIES, BOTTOM_PANEL, DRAWING_CONTROLS, DRAWING_GROUPS, INDICATOR_CATEGORIES, INDICATOR_CATEGORY_PLANNED, LAYOUT_PRESETS, PATTERN_CATEGORIES,
  QUICK_TOOLBAR, RIGHT_PANEL, STRATEGY_CATEGORIES, TOP_MENUS, WORKSPACE_ACTIONS, indicatorCategories, quickStatus, sanitizeQuickPrefs, slotStatus, type Availability, type MenuItem,
} from "../lib/xchart-pro/workspace.ts";
import { CHART_INDICATORS, CHART_INDICATOR_BY_ID, CHART_INDICATOR_INFO } from "../lib/ta/chart-catalog.ts";

const SPEC_COLORS: Record<string, string> = {
  "XChart PRO": "#7C3AED", XIndicators: "#2563EB", XStrategy: "#16A34A", XPattern: "#9333EA", XDraw: "#0891B2", XVolume: "#EA580C", XInterest: "#D97706",
  XFlow: "#DB2777", XLiquidity: "#0284C7", XTape: "#0D9488", "XTrade Intelligence": "#059669", XFrame: "#6366F1", XReversal: "#BE123C", "XMarket Radar": "#2563EB",
  "XVolume Tracker": "#F97316", "XFlow Momentum": "#C026D3", "XSmart Zones": "#14B8A6", XEffort: "#A16207", XGamma: "#8B5CF6", XForecast: "#DB2777", XRisk: "#DC2626",
  "XPortfolio Risk": "#E11D48", "XStrategy Builder": "#0D9488", XBacktest: "#4F46E5", XOptimizer: "#65A30D", XReplay: "#0284C7", "XChart AI": "#A855F7",
  XTemplates: "#64748B", XFreeze: "#475569",
};

test("colour tokens match the B.02.12 specification exactly", () => {
  assert.deepEqual({ ...MODULE_COLORS }, SPEC_COLORS);
  assert.equal(tint("#7C3AED", 0.1), "rgba(124,58,237,0.1)");
  assert.throws(() => tint("red", 0.1));
  // Semantics: green/red pairs, with a colour-blind alternative; gamma has no directional colour.
  assert.notEqual(SEMANTIC_COLORS.bullish, SEMANTIC_COLORS.bearish);
  assert.notEqual(semanticColor("bullish", true), semanticColor("bullish"));
  assert.equal(semanticColor("oi"), "#D97706");
  assert.ok(!("gammaPositive" in SEMANTIC_COLORS));
  // Accents (fixed by the specification) are used for icons, dots and tinted backgrounds with neutral text labels;
  // every accent meets the 3:1 non-text contrast minimum on at least one theme background (recorded limitation:
  // slate XFreeze/XTemplates are low-contrast on dark, teal/orange accents on light — always paired with text labels).
  for (const [m, c] of Object.entries(MODULE_COLORS)) assert.ok(Math.max(contrastRatio(c, "#05070B"), contrastRatio(c, "#FFFFFF")) >= 3, `${m} ${c}`);
});

test("top toolbar has the 22 menus of B.02.2 plus Signals (addendum S.02), Consensus (S.04), Auto Patterns (S.03), Auto Draw (S.05), Analysis Engines (XA.05) and Send to (S.06) in the specified order", () => {
  assert.deepEqual(TOP_MENUS.map((m) => m.label), [
    "Symbol", "Exchange", "Instrument", "Timeframe", "Chart type", "Compare", "Indicators", "Signals", "Consensus", "Strategies", "Patterns", "Auto Patterns", "Auto Draw", "Analysis Engines", "Send to", "Advanced Studies", "Volume & OI",
    "Order Flow", "Liquidity", "Gamma Exposure", "AI Analysis", "Alerts", "Replay", "Layouts", "Templates", "Settings", "Fullscreen", "Screenshot & export",
  ]);
});

const allItems = (): MenuItem[] => [...TOP_MENUS, ...TOP_MENUS.flatMap((m) => m.items), ...PATTERN_CATEGORIES, ...ADVANCED_STUDIES, ...RIGHT_PANEL, ...BOTTOM_PANEL];

test("no misleading active controls: every active entry has a handled action or an existing route", () => {
  const routes = (href: string) => {
    const seg = href.split("?")[0].replace(/^\//, "");
    return [`app/${seg}/page.tsx`, `app/(terminal)/${seg}/page.tsx`].some((p) => existsSync(p));
  };
  for (const it of allItems()) {
    if (it.status === "planned") {
      assert.match(it.package, /^(B\.\d\d|4\.1)/, `${it.id} planned without a package`);
      assert.ok(it.reason.length > 5, `${it.id} planned without a reason`);
      continue;
    }
    if (it.action) assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes(it.action), `${it.id} action ${it.action}`);
    if (it.href) assert.ok(routes(it.href), `${it.id} links to a missing route ${it.href}`);
  }
  // Menus with sub-items must not be active with nothing actionable inside.
  // Advanced Studies lists ADVANCED_STUDIES instead of items, so it needs an active study there.
  for (const m of TOP_MENUS) if (m.status === "active" && !m.action && !m.href) assert.ok(m.items.some((i) => i.status === "active") || (m.id === "advanced-studies" && ADVANCED_STUDIES.some((s) => s.status === "active")), m.id);
  // Order flow, liquidity and DOM-like capabilities stay planned (no verified data).
  for (const id of ["order-flow", "liquidity"]) assert.equal(TOP_MENUS.find((m) => m.id === id)!.status, "planned");
  // Advanced Studies became active in B.70: every study it lists runs on the chart.
  assert.equal(TOP_MENUS.find((m) => m.id === "advanced-studies")!.status, "active");
  assert.ok(ADVANCED_STUDIES.every((s) => s.status === "active"));
  // Replay became active in B.27 (bar replay without future bars); it must run the terminal's replay action.
  const replay = TOP_MENUS.find((m) => m.id === "replay")!;
  assert.equal(replay.status, "active"); assert.equal(replay.action, "replay");
});

test("the terminal handles every workspace action (typed handler map)", () => {
  const src = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  assert.match(src, /const handlers: Record<WorkspaceAction, \(\) => void>/);
  for (const a of WORKSPACE_ACTIONS) assert.ok(src.includes(`"${a}":`) || src.includes(`${a}:`), `handler for ${a}`);
});

test("drawing toolbar: 24 groups, controls, and tools active only when registered", () => {
  assert.equal(DRAWING_GROUPS.length, 24);
  assert.deepEqual(DRAWING_GROUPS.map((g) => g.label), [
    "Cursor tools", "Trendlines", "Channels", "Fibonacci", "Pitchfork", "Gann", "Patterns", "Elliott Waves", "Cycles", "Forecasting", "Projections",
    "Volume-based tools", "Open Interest tools", "Order Flow tools", "Liquidity tools", "Gamma Exposure tools", "Position and risk tools",
    "Measurement tools", "Geometric shapes", "Brushes", "Arrows", "Annotations", "Icons and emojis", "AI Smart Drawings",
  ]);
  assert.deepEqual(DRAWING_CONTROLS.map((c) => c.id), ["magnet", "stay", "zoom-in", "zoom-out", "box-zoom", "reset-zoom", "lock-all", "hide-all", "undo", "redo", "delete", "delete-all", "object-tree"]);
  const registered = new Set(["trendline", "rectangle"]);
  const slots = DRAWING_GROUPS.flatMap((g) => g.tools);
  const active = slots.filter((s) => slotStatus(s, registered).status === "active").map((s) => s.tool).sort();
  assert.deepEqual(active, ["cursor", "rectangle", "trendline"]);
  // Tool ids are unique across groups.
  assert.equal(new Set(slots.map((s) => s.tool)).size, slots.length);
});

test("quick toolbar: 22 entries, active only with a registered backing, customisation sanitised", () => {
  assert.equal(QUICK_TOOLBAR.length, 22);
  assert.ok(QUICK_TOOLBAR.every((q) => quickStatus(q, new Set()).status === "planned"));
  const avwap = QUICK_TOOLBAR.find((q) => q.id === "avwap")!;
  assert.equal(quickStatus(avwap, new Set(["anchored-vwap"])).status, "active");
  const gex = QUICK_TOOLBAR.find((q) => q.id === "gex")!;
  assert.equal(quickStatus(gex, new Set(["anchored-vwap"])).status, "planned");
  const p = sanitizeQuickPrefs({ order: ["dom", "bogus", "dom", 5], hidden: ["footprint", "nope"] });
  assert.equal(p.order[0], "dom");
  assert.equal(p.order.length, 22);
  assert.deepEqual(p.hidden, ["footprint"]);
  assert.equal(sanitizeQuickPrefs("garbage").order.length, 22);
});

test("panels, presets and taxonomies have the specified sizes", () => {
  assert.equal(RIGHT_PANEL.length, 22);
  assert.equal(BOTTOM_PANEL.length, 15);
  assert.equal(LAYOUT_PRESETS.length, 15);
  assert.equal(STRATEGY_CATEGORIES.length, 26);
  assert.equal(PATTERN_CATEGORIES.length, 15);
  assert.equal(ADVANCED_STUDIES.length, 11);
  assert.equal(INDICATOR_CATEGORIES.length, 14);
  // Operational presets reference real indicators and parameters only.
  for (const p of LAYOUT_PRESETS) {
    if (p.status !== "active" || !p.config) continue;
    for (const ind of p.config.indicators) {
      const def = CHART_INDICATOR_BY_ID[ind.id];
      assert.ok(def, `${p.id}: unknown indicator ${ind.id}`);
      for (const k of Object.keys(ind.params)) assert.ok(def.params.some((x) => x.key === k), `${p.id}: ${ind.id} has no parameter ${k}`);
    }
  }
  // Planned presets never carry a configuration (no fabricated data).
  for (const p of LAYOUT_PRESETS) if (p.status === "planned") assert.equal(p.config, undefined);
});

test("indicator taxonomy keeps every existing indicator and documents data requirements", () => {
  assert.ok(CHART_INDICATORS.length >= 195);
  const counts: Record<string, number> = {};
  for (const d of CHART_INDICATORS) {
    const c = indicatorCategories(d);
    assert.ok(c.length >= 1, d.id);
    for (const x of c) counts[x] = (counts[x] ?? 0) + 1;
    const info = CHART_INDICATOR_INFO[d.id];
    assert.ok(info && info.description.length > 3, `description for ${d.id}`);
    assert.ok(info.requires.includes("OHLC"));
  }
  for (const c of ["Trend", "Moving averages", "Momentum", "Oscillators", "Volatility", "Volume", "Statistical"]) assert.ok(counts[c] > 0, c);
  // Categories without indicators are explicitly planned instead of silently empty.
  for (const c of INDICATOR_CATEGORIES) if (!counts[c] && c !== "Custom indicators" && c !== "Cycles") assert.ok(INDICATOR_CATEGORY_PLANNED[c], `${c} empty and not planned`);
  assert.deepEqual(indicatorCategories({ id: "x", name: "y", category: "Trend" }, true), ["Custom indicators"]);
});

test("planned entries are rendered without actions (UI contract)", () => {
  const ui = readFileSync("components/chart/pro/workspace-ui.tsx", "utf8");
  assert.match(ui, /aria-disabled="true"/);
  assert.match(ui, /No data is shown/);
  const p: Availability = { status: "planned", package: "B.34", reason: "x" };
  assert.equal(p.status, "planned");
});
