import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAIN, MAX_TEMPLATES, MTF_TEMPLATE, TEMPLATE_FORMAT, addTemplate, captureTemplate, checkTemplate, exportTemplates, parseImport, parseStore, renameTemplate,
  resolveTemplate, syncIndex, periodEnd, createCrossBus, DEFAULT_PARTS, type CrossMsg, type WorkspaceState, type WorkspaceTemplate,
} from "../lib/xchart-pro/templates/xtemplates.ts";
import { checkSetup } from "../lib/xchart-pro/chart-grid.ts";
import { LAYOUT_PRESETS, QUICK_TOOLBAR, TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

const TOOLS = new Set(["trendline", "horizontal-line"]);
let seed = 1;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const ctx = { now: 1_765_000_000_000, rand };
const quick = { order: QUICK_TOOLBAR.map((q) => q.id), hidden: ["dom"] };
const state = (over: Partial<WorkspaceState> = {}): WorkspaceState => ({
  symbol: "NSE:RELIANCE", tf: "1D", style: "candles",
  indicators: [{ id: "ema", params: { length: 20 }, styles: { ema: { color: "#2563EB", width: 2 } } }, { id: "rsi", params: { length: 14 }, placement: "separate" }],
  setup: { v: 1, grid: "2h", cells: [{ symbol: "NSE:RELIANCE", tf: "1D", style: "candles", indicators: [] }, { symbol: "NSE:RELIANCE", tf: "1W", style: "candles", indicators: [{ id: "sma", params: { length: 10 } }] }] },
  link: { symbol: true, crosshair: false }, quick, drawStyles: { trendline: { color: "#ff0000", width: 2 } } as never, ...over,
});

test("capture → store → resolve round trip: instrument-independent, validated and versioned", () => {
  const r = captureTemplate(state(), { name: "Swing setup", description: "EMA + RSI with weekly" }, { ...DEFAULT_PARTS, quick: true, drawStyles: true }, TOOLS, ctx);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.errors));
  const t = r.ok ? r.template : (null as never);
  assert.equal(t.format, TEMPLATE_FORMAT); assert.equal(t.version, 1);
  assert.equal(t.layout!.cells[0].symbol, MAIN, "the chart that showed the main instrument is stored as $main");
  assert.deepEqual(t.main.indicators![0].styles, { ema: { color: "#2563EB", width: 2 } });
  assert.equal(t.main.tf, null, "timeframe is kept by default");
  // Stored as JSON and read back: identical.
  const back = parseStore(JSON.parse(JSON.stringify([t])), TOOLS);
  assert.deepEqual(back, [t]);
  // Applied on another instrument: $main resolves to it, the result is a valid chart setup.
  const a = resolveTemplate(t, state({ symbol: "NSE:TCS", tf: "1W", indicators: [], setup: { v: 1, grid: "1", cells: [{ symbol: "NSE:TCS", tf: "1W", style: "line", indicators: [] }] }, style: "line", link: { symbol: false, crosshair: false } }));
  assert.equal(a.tf, "1W");
  assert.deepEqual(a.setup!.cells.map((c) => c.symbol), ["NSE:TCS", "NSE:TCS"]);
  assert.ok(checkSetup(a.setup).ok);
  assert.ok(a.changes.some((c) => c.startsWith("chart type line → candles")));
  assert.ok(a.changes.some((c) => c.startsWith("add ema(length=20), rsi(length=14)")));
  assert.ok(a.changes.some((c) => c.startsWith("charts 1 → 2")));
  assert.ok(a.changes.some((c) => c.startsWith("linking")));
  // Applying a template to the workspace it came from changes nothing in the chart.
  const same = resolveTemplate(t, state());
  assert.deepEqual(same.changes.filter((c) => !c.startsWith("drawing default styles")), []);
});

test("validation on load rejects bad values and never repairs them silently", () => {
  const ok = captureTemplate(state(), { name: "Base" }, DEFAULT_PARTS, TOOLS, ctx);
  assert.ok(ok.ok);
  const base = ok.ok ? ok.template : (null as never);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the cases poke into nested JSON on purpose
  type J = any;
  const bad = (mut: (x: J) => void) => { const x = JSON.parse(JSON.stringify(base)); mut(x); return checkTemplate(x, TOOLS); };
  const cases: [string, (x: J) => void, RegExp][] = [
    ["unknown indicator", (x) => { x.main.indicators[0].id = "not-real"; }, /unknown indicator/],
    ["non-finite param", (x) => { x.main.indicators[0].params.length = "20"; }, /param/],
    ["colour injection", (x) => { x.main.indicators[0].styles.ema.color = "url(javascript:alert(1))"; }, /colour/],
    ["width", (x) => { x.main.indicators[0].styles.ema.width = 99; }, /width/],
    ["chart type", (x) => { x.main.style = "3d-pie"; }, /chart type/],
    ["timeframe", (x) => { x.main.tf = "2D"; }, /timeframe/],
    ["grid/cell mismatch", (x) => { x.layout.grid = "4"; }, /grid does not match/],
    ["bad cell symbol", (x) => { x.layout.cells[0].symbol = "<script>"; }, /symbol invalid/],
    ["reserved placeholder", (x) => { x.layout.cells[0].symbol = "TPL:MAIN"; }, /reserved/],
    ["too many charts", (x) => { x.layout.cells = [1, 2, 3, 4].map(() => x.layout.cells[0]); x.layout.grid = "4"; }, /at most 3 extra/],
    ["name markup", (x) => { x.name = "<b>x</b>"; }, /name/],
    ["link type", (x) => { x.link.symbol = "yes"; }, /link/],
    ["bad id", (x) => { x.id = "../../etc"; }, /id invalid/],
  ];
  for (const [label, mut, re] of cases) {
    const r = bad(mut);
    assert.equal(r.ok, false, label);
    assert.ok(!r.ok && r.errors.some((e) => re.test(e)), `${label}: ${!r.ok && r.errors.join("; ")}`);
  }
  // Newer versions are refused, not guessed at; empty templates are refused.
  const newer = checkTemplate({ ...base, version: 2 });
  assert.ok(!newer.ok && /newer version/.test(newer.errors[0]));
  const empty = checkTemplate({ format: TEMPLATE_FORMAT, version: 1, id: "t-x", name: "E", createdAt: 1, main: {} });
  assert.ok(!empty.ok && /empty/.test(empty.errors.join()));
  // Unknown drawing tools and quick-toolbar ids are dropped with a warning (not an error).
  const w = checkTemplate({ ...base, quick: { order: ["dom", "nope"], hidden: [] }, drawStyles: { trendline: { color: "#00ff00", width: 1 }, "no-such-tool": { color: "#000", width: 1 } } }, TOOLS);
  assert.ok(w.ok);
  assert.ok(w.ok && w.warnings.length === 2);
  assert.ok(w.ok && w.template.quick!.order.length === QUICK_TOOLBAR.length);
  // Price-based chart settings are validated with the chart engine's own rules.
  const renko = checkTemplate({ ...base, main: { ...base.main, style: "renko", typeSettings: { method: "fixed", size: 2, bogus: 1 } } }, TOOLS);
  assert.ok(renko.ok);
  assert.ok(renko.ok && renko.template.main.typeSettings!.size === 2 && !("bogus" in renko.template.main.typeSettings!));
  assert.ok(renko.ok && renko.warnings.some((x) => /bogus/.test(x)));
});

test("migration of pre-B.67 indicator templates and saved charts", () => {
  const legacy = checkTemplate({ name: "My EMAs", indicators: [{ id: "ema", params: { length: 9 } }, { id: "ema", params: { length: 21 } }] }, TOOLS, ctx);
  assert.ok(legacy.ok);
  assert.equal(legacy.ok && legacy.migratedFrom, "indicator-template");
  assert.ok(legacy.ok && legacy.template.main.style === null && legacy.template.layout === null && legacy.template.main.indicators!.length === 2);
  const saved = checkTemplate({ name: "Pair", setup: { v: 1, grid: "2v", cells: [{ symbol: "NSE:INFY", tf: "1D", style: "candles", indicators: [] }, { symbol: "NSE:TCS", tf: "1D", style: "line", indicators: [] }] } }, TOOLS, ctx);
  assert.ok(saved.ok);
  assert.equal(saved.ok && saved.migratedFrom, "saved-chart");
  assert.equal(saved.ok && saved.template.layout!.cells[0].symbol, "NSE:TCS", "a different instrument stays fixed");
  const bare = checkTemplate({ v: 1, grid: "2h", cells: [{ symbol: "NSE:INFY", tf: "1D", style: "candles", indicators: [] }, { symbol: "NSE:INFY", tf: "1W", style: "candles", indicators: [] }] }, TOOLS, ctx);
  assert.ok(bare.ok && bare.template.layout!.cells[0].symbol === MAIN);
  // Migrated entries are not accepted silently from storage (storage holds only version-1 templates).
  assert.deepEqual(parseStore([{ name: "x", indicators: [{ id: "ema", params: {} }] }]), []);
  assert.equal(checkTemplate({ hello: 1 }).ok, false);
});

test("store: unique names, limits, rename, import/export with fresh ids", () => {
  const mk = (name: string) => { const r = captureTemplate(state(), { name }, DEFAULT_PARTS, TOOLS, ctx); assert.ok(r.ok); return (r as { template: WorkspaceTemplate }).template; };
  let list: WorkspaceTemplate[] = [];
  const a = mk("Alpha");
  let r = addTemplate(list, a); assert.ok(r.ok); list = r.ok ? r.list : list;
  assert.equal(addTemplate(list, mk("alpha")).ok, false, "names are case-insensitively unique");
  r = addTemplate(list, mk("ALPHA"), true); assert.ok(r.ok && r.list.length === 1, "explicit replace");
  for (let i = 0; i < MAX_TEMPLATES - 1; i++) { const x = addTemplate(list, mk(`T${i}`)); assert.ok(x.ok); list = x.ok ? x.list : list; }
  assert.equal(list.length, MAX_TEMPLATES);
  assert.equal(addTemplate(list, mk("One more")).ok, false);
  assert.equal(renameTemplate(list, a.id, "T3").ok, false);
  const rn = renameTemplate(list, a.id, "Renamed", "New description");
  assert.ok(rn.ok && rn.list.find((x) => x.id === a.id)!.name === "Renamed");
  assert.equal(renameTemplate(list, a.id, "<x>").ok, false);

  const file = JSON.stringify(exportTemplates(list.slice(0, 3), ctx.now));
  const imp = parseImport(file, TOOLS, ctx);
  assert.equal(imp.templates.length, 3); assert.deepEqual(imp.rejected, []);
  assert.ok(imp.templates.every((t) => !list.slice(0, 3).some((x) => x.id === t.id)), "imports get fresh ids");
  assert.deepEqual(imp.templates.map((t) => t.name), list.slice(0, 3).map((t) => t.name));
  const mixed = parseImport(JSON.stringify([list[0], { format: TEMPLATE_FORMAT, version: 1, id: "t-a", name: "Bad", createdAt: 1, main: { style: "nope" } }, { name: "Legacy", indicators: [{ id: "rsi", params: { length: 7 } }] }]), TOOLS, ctx);
  assert.equal(mixed.templates.length, 2); assert.equal(mixed.migrated, 1); assert.equal(mixed.rejected.length, 1);
  assert.match(mixed.rejected[0], /"Bad"/);
  assert.equal(parseImport("{not json", TOOLS).rejected[0], "not valid JSON");
  assert.match(parseImport(JSON.stringify({ format: "xchart-workspace-templates", version: 9, templates: [] })).rejected[0], /newer version/);
});

test("linked multi-timeframe preset and crosshair synchronisation", () => {
  assert.ok(checkTemplate(MTF_TEMPLATE).ok, "built-in preset passes the same validation");
  const a = resolveTemplate(MTF_TEMPLATE, state({ symbol: "NSEIDX:NIFTY 50", setup: { v: 1, grid: "1", cells: [{ symbol: "NSEIDX:NIFTY 50", tf: "1D", style: "candles", indicators: [] }] }, link: { symbol: false, crosshair: false } }));
  assert.deepEqual(a.setup!.cells.map((c) => [c.symbol, c.tf]), [["NSEIDX:NIFTY 50", "1D"], ["NSEIDX:NIFTY 50", "1W"], ["NSEIDX:NIFTY 50", "1M"]]);
  assert.equal(a.indicators, null, "keeps the user's indicators");
  assert.deepEqual(a.link, { symbol: true, crosshair: true });
  // Daily bars (Mon–Fri) and weekly bars starting on Mondays.
  const day = 86400, mon = 1_767_571_200; // a Monday 00:00 UTC
  const daily = Array.from({ length: 15 }, (_, i) => mon + Math.floor(i / 5) * 7 * day + (i % 5) * day);
  const weekly = [mon, mon + 7 * day, mon + 14 * day];
  // Wednesday of week 2 → weekly bar 1; and each weekly bar → the last daily bar of that week.
  assert.equal(syncIndex(weekly, daily[7], "1D", "1W"), 1);
  assert.equal(syncIndex(daily, weekly[1], "1W", "1D"), 9);
  assert.equal(syncIndex(daily, daily[3], "1D", "1D"), 3, "same timeframe maps to the same bar");
  assert.equal(syncIndex(weekly, mon - 3 * day, "1D", "1W"), null, "before the first bar");
  assert.equal(syncIndex(weekly, mon + 60 * day, "1D", "1W"), null, "after the last bar's period");
  assert.equal(syncIndex([], mon, "1D", "1D"), null);
});

test("crosshair bus drops repeated values, so two linked charts cannot keep redrawing each other", () => {
  const bus = createCrossBus();
  const got: CrossMsg[] = [];
  const off = bus.subscribe((m) => got.push(m));
  bus.emit({ source: 1, t: null, tf: "1W" }); // pointer was never over chart 1: nothing to send
  bus.emit({ source: 0, t: 100, tf: "1D" });
  bus.emit({ source: 0, t: 100, tf: "1D" }); // overlay redraw with the same bar
  bus.emit({ source: 1, t: null, tf: "1W" }); // chart 1 redrawn by the linked crosshair reports "no pointer" again
  bus.emit({ source: 0, t: 186_400, tf: "1D" });
  bus.emit({ source: 0, t: null, tf: "1D" });
  assert.deepEqual(got.map((m) => m.t), [100, 186_400, null]);
  // A simulated ping-pong: each receiver redraws and re-reports its own (unchanged) state; the loop ends at once.
  let hops = 0;
  const bus2 = createCrossBus();
  bus2.subscribe((m) => { if (++hops > 50) return; if (m.source === 0) bus2.emit({ source: 1, t: null, tf: "1W" }); else bus2.emit({ source: 0, t: 5, tf: "1D" }); });
  bus2.emit({ source: 0, t: 5, tf: "1D" });
  assert.ok(hops < 5, `hops ${hops}`);
  off();
  bus.emit({ source: 0, t: 7, tf: "1D" });
  assert.equal(got.length, 3);
});

test("workspace wiring: template actions, active multi-timeframe and custom presets, counts unchanged", () => {
  assert.ok(WORKSPACE_ACTIONS.includes("workspace-templates") && WORKSPACE_ACTIONS.includes("mtf-preset"));
  assert.equal(LAYOUT_PRESETS.length, 15);
  const mtf = LAYOUT_PRESETS.find((p) => p.id === "mtf")!;
  assert.equal(mtf.status, "active");
  assert.equal(mtf.status === "active" && mtf.action, "mtf-preset");
  const custom = LAYOUT_PRESETS.find((p) => p.id === "custom")!;
  assert.equal(custom.status === "active" && custom.action, "workspace-templates");
  const menu = TOP_MENUS.find((m) => m.id === "templates")!;
  assert.deepEqual(menu.items.map((i) => i.status === "active" && i.action), ["workspace-templates", "mtf-preset", "indicator-templates"]);
  // The built-in preset uses end-of-day timeframes only (NSE intraday bars are not stored) and is itself a valid template.
  const r = checkTemplate(JSON.parse(JSON.stringify(MTF_TEMPLATE)));
  assert.ok(r.ok);
  assert.deepEqual([MTF_TEMPLATE.main.tf, ...MTF_TEMPLATE.layout!.cells.map((c) => c.tf)], ["1D", "1W", "1M"]);
});

test("review fixes: style-only and chart-setting differences are previewed; excluded linking keeps the current links", () => {
  const s = state({ setup: { v: 1, grid: "1", cells: [{ symbol: "NSE:RELIANCE", tf: "1D", style: "candles", indicators: [] }] } });
  const saved = captureTemplate(s, { name: "Styled" }, { ...DEFAULT_PARTS, layout: false, link: false }, TOOLS, ctx);
  assert.ok(saved.ok);
  const t = saved.ok ? saved.template : (null as never);
  // Linking excluded: stored as null, and applying keeps whatever linking is on now.
  assert.equal(t.link, null);
  const linkedNow = resolveTemplate(t, { ...s, link: { symbol: true, crosshair: true } });
  assert.deepEqual(linkedNow.link, { symbol: true, crosshair: true });
  assert.ok(!linkedNow.changes.some((c) => c.startsWith("linking")));
  // Only an indicator colour changed since saving: the preview lists it, so Apply is possible.
  const recoloured = { ...s, indicators: s.indicators.map((x, i) => (i === 0 ? { ...x, styles: { ema: { color: "#DC2626", width: 2 } } } : x)) };
  assert.deepEqual(resolveTemplate(t, recoloured).changes, ["indicator styles, fills, precision, placement or visibility"]);
  assert.deepEqual(resolveTemplate(t, s).changes, []);
  assert.deepEqual(resolveTemplate(t, { ...s, indicators: [...s.indicators].reverse() }).changes, ["indicator order"]);
  assert.deepEqual(resolveTemplate(t, { ...s, indicators: s.indicators.map((x) => ({ ...x, hidden: false })) }).changes, [], "default values are not a change");
  // Only a chart-type setting changed (Renko box size).
  const renko = state({ style: "renko", typeSettings: { boxSize: 10 }, setup: s.setup });
  const rt = captureTemplate(renko, { name: "Renko 10" }, { ...DEFAULT_PARTS, layout: false }, TOOLS, ctx);
  assert.ok(rt.ok);
  const r2 = resolveTemplate(rt.ok ? rt.template : (null as never), { ...renko, typeSettings: { boxSize: 25 } });
  assert.deepEqual(r2.changes, ["renko settings"]);
});

test("review fix: monthly crosshair mapping uses calendar months, not 31 days", () => {
  const d = (y: number, m: number, day: number) => Date.UTC(y, m - 1, day, 3, 45) / 1000; // 09:15 IST sessions
  // February 2026's first session is Feb 2; its last is Feb 27; March starts on Mar 2.
  const daily = [d(2026, 1, 30), d(2026, 2, 2), d(2026, 2, 3), d(2026, 2, 27), d(2026, 3, 2), d(2026, 3, 3)];
  const monthly = [d(2026, 1, 1), d(2026, 2, 2), d(2026, 3, 2)];
  assert.equal(syncIndex(daily, monthly[1], "1M", "1D"), 3, "February's monthly bar → Feb 27, not March");
  assert.equal(syncIndex(monthly, daily[4], "1D", "1M"), 2);
  assert.equal(syncIndex(monthly, daily[3], "1D", "1M"), 1);
  assert.equal(periodEnd(d(2026, 2, 2), "1M"), Date.UTC(2026, 2, 1) / 1000 - 1);
  // A week starting on a Tuesday holiday still ends on Sunday.
  assert.equal(periodEnd(d(2026, 3, 3), "1W"), Date.UTC(2026, 2, 9) / 1000 - 1);
});

test("review fix: every indicator setting survives capture and is validated", () => {
  const full = {
    id: "macd", params: { fast: 12, slow: 26, signal: 9 }, placement: "separate" as const, hidden: false,
    styles: { hist: { colors: ["#16A34A", "#DC2626", "rgba(22,163,74,0.5)"], width: 2 } },
    fills: { cloud: { color: "#2563EB", down: "#DC2626", opacity: 0.2, visible: true } },
    precision: 3, visibility: { minutes: false, hours: true, days: true, weeks: true, months: false },
    scaleLabels: false, statusValues: false, statusInputs: true,
  };
  const r = captureTemplate(state({ indicators: [full] }), { name: "Full" }, { ...DEFAULT_PARTS, layout: false }, TOOLS, ctx);
  assert.ok(r.ok, r.ok ? "" : r.errors.join("; "));
  const ind = r.ok ? r.template.main.indicators![0] : (null as never);
  for (const k of ["styles", "fills", "precision", "visibility", "scaleLabels", "statusValues", "statusInputs", "placement"] as const) assert.deepEqual(ind[k], full[k], k);
  const bad = (patch: object) => checkTemplate({ ...JSON.parse(JSON.stringify(r.ok ? r.template : null)), main: { ...JSON.parse(JSON.stringify(r.ok ? r.template.main : null)), indicators: [{ ...full, ...patch }] } }, TOOLS);
  assert.equal(bad({ styles: { hist: { colors: ["javascript:alert(1)"] } } }).ok, false);
  assert.equal(bad({ fills: { cloud: { opacity: 3 } } }).ok, false);
  assert.equal(bad({ visibility: { minutes: true } }).ok, false);
  assert.equal(bad({ scaleLabels: "no" }).ok, false);
});

test("review fix: an included drawing-style set replaces the current one, an empty set included", () => {
  const empty = captureTemplate(state({ drawStyles: {} }), { name: "No styles" }, { ...DEFAULT_PARTS, drawStyles: true }, TOOLS, ctx);
  assert.ok(empty.ok);
  const t = empty.ok ? empty.template : (null as never);
  assert.deepEqual(t.drawStyles, {}, "an empty included set is kept as a set, not dropped");
  const later = state({ drawStyles: { trendline: { color: "#ff0000", width: 2 } } as never });
  const r = resolveTemplate(t, later);
  assert.deepEqual(r.drawStyles, {});
  assert.ok(r.changes.some((c) => c.startsWith("drawing default styles replaced")));
  assert.ok(!resolveTemplate(t, state({ drawStyles: {} })).changes.some((c) => c.startsWith("drawing")), "same set: no change");
});
