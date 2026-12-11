/**
 * Multi-chart layouts and named saved charts (added with B.31): grid logic, strict validation, the saved-chart store
 * on a scratch Postgres (migration 012), the route contract, and the engine's axis interactions.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freshDb, makeUser, noDbReason } from "./helpers/test-db.ts";
import { MIGRATIONS } from "../lib/migrations/index.ts";
import {
  GRIDS, GRID_BY_ID, MAX_CHARTS, MAX_SAVED_CHARTS, addChart, cellPlacement, checkSavedChart, checkSetup, cleanName, gridFor, gridTemplate, gridsFor,
  nameTaken, newSavedId, removeChart, setGrid, validSavedId, type ChartCellConfig, type ChartSetup,
} from "../lib/xchart-pro/chart-grid.ts";
import { deleteSavedChart, listSavedCharts, putSavedChart, savedChartsAvailable } from "../lib/xchart-pro/chart-store.ts";

const cell = (symbol = "NSEIDX:NIFTY 50", tf = "1D"): ChartCellConfig => ({ symbol, tf, style: "candles", indicators: [{ id: "ema", params: { length: 20 } }] });
const one: ChartSetup = { v: 1, grid: "1", cells: [cell()] };

test("grids: side by side and stacked for two, two orientations for three, 2 × 2 for four", () => {
  assert.deepEqual(gridsFor(2).map((g) => g.id), ["2h", "2v"]);
  assert.equal(GRID_BY_ID["2h"].cols, 2); // side by side: columns
  assert.equal(GRID_BY_ID["2v"].rows, 2); // stacked: rows
  assert.deepEqual(gridsFor(3).map((g) => g.id), ["3l", "3t"]);
  for (const g of GRIDS) {
    assert.equal(g.spans.length, g.count);
    // Every cell of the grid is covered exactly once.
    const covered = new Map<string, number>();
    for (const s of g.spans) {
      const [c0, cs] = s.col.split("/").map((x) => x.trim()), [r0, rs] = s.row.split("/").map((x) => x.trim());
      const cspan = cs ? Number(cs.replace("span", "")) : 1, rspan = rs ? Number(rs.replace("span", "")) : 1;
      for (let c = 0; c < cspan; c++) for (let r = 0; r < rspan; r++) { const k = `${Number(c0) + c},${Number(r0) + r}`; covered.set(k, (covered.get(k) ?? 0) + 1); }
    }
    assert.equal(covered.size, g.cols * g.rows, g.id);
    assert.ok([...covered.values()].every((n) => n === 1), g.id);
  }
  assert.deepEqual(gridTemplate("2v"), { gridTemplateColumns: "repeat(1, minmax(0, 1fr))", gridTemplateRows: "repeat(2, minmax(0, 1fr))" });
  assert.deepEqual(cellPlacement("3l", 0), { gridColumn: "1", gridRow: "1 / span 2" });
});

test("add, remove and re-grid charts; orientation is kept where possible", () => {
  let s = one;
  const r1 = addChart(s, cell("NSE:RELIANCE"));
  assert.ok(r1.ok); s = r1.setup;
  assert.equal(s.grid, "2h");
  const st = setGrid(s, "2v"); assert.ok(st.ok); s = st.setup;
  const r2 = addChart(s, cell("NSE:TCS")); assert.ok(r2.ok); s = r2.setup;
  assert.equal(s.grid, "3t", "stacked stays stacked-first");
  const r3 = addChart(s, cell("NSE:INFY")); assert.ok(r3.ok); s = r3.setup;
  assert.equal(s.grid, "4");
  assert.equal(addChart(s, cell()).ok, false, `at most ${MAX_CHARTS}`);
  assert.equal(setGrid(s, "2h").ok, false, "a grid must match the chart count");
  const rm = removeChart(s, 0); assert.ok(rm.ok);
  assert.equal(rm.setup.cells[0].symbol, "NSE:RELIANCE", "deleting the main chart promotes the next one");
  assert.equal(rm.setup.grid, gridFor(3, "4"));
  assert.equal(removeChart(one, 0).ok, false, "the last chart stays");
  assert.equal(removeChart(s, 9).ok, false);
  // The copy is independent of the source cell.
  const src = cell(); const a = addChart(one, src); assert.ok(a.ok); a.setup.cells[1].indicators[0].params.length = 99;
  assert.equal(src.indicators[0].params.length, 20);
});

test("setups and saved charts are validated strictly", () => {
  assert.ok(checkSetup(one).ok);
  const bad = (x: unknown) => { const r = checkSetup(x); assert.equal(r.ok, false); return r.ok ? [] : r.errors; };
  bad(null);
  bad({ ...one, v: 2 });
  bad({ ...one, grid: "2h" });
  bad({ ...one, cells: [] });
  bad({ v: 1, grid: "4", cells: [cell(), cell(), cell(), cell(), cell()] });
  assert.match(bad({ ...one, cells: [{ ...cell(), symbol: "<script>" }] }).join(), /symbol/);
  assert.match(bad({ ...one, cells: [{ ...cell(), tf: "7m" }] }).join(), /timeframe/);
  assert.match(bad({ ...one, cells: [{ ...cell(), style: "nope" }] }).join(), /chart type/);
  assert.match(bad({ ...one, cells: [{ ...cell(), indicators: [{ id: "no-such" }] }] }).join(), /unknown indicator/);
  assert.match(bad({ ...one, cells: [{ ...cell(), indicators: [{ id: "ema", params: { length: "20" } }] }] }).join(), /param/);
  assert.match(bad({ ...one, cells: [{ ...cell(), indicators: [{ id: "ema", params: { length: Infinity } }] }] }).join(), /param/);
  const extra = checkSetup({ ...one, code: "alert(1)", cells: [{ ...cell(), script: "x" }] });
  assert.ok(extra.ok && !("code" in extra.setup) && !("script" in extra.setup.cells[0]), "unknown keys are dropped");

  assert.equal(cleanName("  Nifty   and Bank  "), "Nifty and Bank");
  for (const n of ["", "   ", "x".repeat(61), "a<b", "tab\u0007"]) assert.equal(cleanName(n), null, JSON.stringify(n));
  const id = newSavedId(() => 0.5);
  assert.ok(validSavedId(id) && !validSavedId("c-UPPER") && !validSavedId("x-1"));
  assert.ok(checkSavedChart({ id, name: "Daily", setup: one }).ok);
  assert.equal(checkSavedChart({ id, name: "", setup: one }).ok, false);
  assert.equal(checkSavedChart({ id: "bad", name: "Daily", setup: one }).ok, false);
  assert.ok(nameTaken([{ id: "c-a", name: "Daily" }], "  daily ") && !nameTaken([{ id: "c-a", name: "Daily" }], "daily", "c-a"));
});

test("saved-chart store on Postgres: isolation, unique names, upsert, limit, delete", { skip: noDbReason }, async () => {
  const sql = await freshDb("savedcharts");
  try {
    assert.equal(await savedChartsAvailable(sql), true);
    const alice = await makeUser(sql, "alice@example.test"), bob = await makeUser(sql, "bob@example.test");
    const two: ChartSetup = { v: 1, grid: "2v", cells: [cell(), cell("NSE:RELIANCE", "1W")] };
    assert.deepEqual(await putSavedChart(sql, alice, { chart: { id: "c-a1", name: "Daily pair", setup: two } }, 1000), { status: 200, modifiedAt: 1000 });
    assert.equal((await listSavedCharts(sql, bob)).length, 0, "bob sees none of alice's");
    assert.equal((await putSavedChart(sql, bob, { chart: { id: "c-a1", name: "Daily pair", setup: one } }, 1100)).status, 200, "same id and name for another user is fine");
    const [a] = await listSavedCharts(sql, alice);
    assert.deepEqual(a, { id: "c-a1", name: "Daily pair", setup: two, modifiedAt: 1000 }, "bob's write never touches alice's row");
    assert.equal((await putSavedChart(sql, alice, { chart: { id: "c-a2", name: "DAILY PAIR", setup: one } })).status, 409, "names are unique per user, ignoring case");
    assert.equal((await putSavedChart(sql, alice, { chart: { id: "c-a1", name: "Renamed", setup: one } }, 2000)).status, 200, "rename in place");
    assert.deepEqual((await listSavedCharts(sql, alice)).map((c) => [c.id, c.name, c.setup.grid, c.modifiedAt]), [["c-a1", "Renamed", "1", 2000]]);
    const bad = await putSavedChart(sql, alice, { chart: { id: "c-a3", name: "Bad", setup: { ...one, cells: [{ ...cell(), tf: "9h" }] } } });
    assert.equal(bad.status, 400);
    for (let i = 1; i < MAX_SAVED_CHARTS; i++) assert.equal((await putSavedChart(sql, alice, { chart: { id: `c-n${i}`, name: `Chart ${i}`, setup: one } }, 3000 + i)).status, 200);
    assert.equal((await putSavedChart(sql, alice, { chart: { id: "c-over", name: "One too many", setup: one } })).status, 409);
    assert.equal((await putSavedChart(sql, alice, { chart: { id: "c-n1", name: "Edit at limit", setup: one } })).status, 200, "editing an existing one at the limit is fine");
    assert.equal(await deleteSavedChart(sql, bob, "c-a1"), true);
    assert.equal((await listSavedCharts(sql, alice)).length, MAX_SAVED_CHARTS, "bob deleting his copy leaves alice's");
    assert.equal(await deleteSavedChart(sql, alice, "c-n1"), true);
    assert.equal(await deleteSavedChart(sql, alice, "c-n1"), false);
    const names = (await listSavedCharts(sql, alice)).map((c) => c.name.toLowerCase());
    assert.deepEqual(names, [...names].sort(), "listed by name");
  } finally {
    await sql.end();
  }
});

test("route contract, migration and no dynamic code", () => {
  const route = readFileSync("app/api/charts/saved/route.ts", "utf8");
  for (const m of ["GET", "PUT", "DELETE"]) assert.match(route, new RegExp(`export const ${m} = userHandler`));
  assert.equal(route.match(/rateLimit\("savedCharts", user\.id\)/g)?.length, 3);
  const mig = MIGRATIONS.find((m) => m.id === "012-saved-charts");
  assert.ok(mig && /REFERENCES users\(id\) ON DELETE CASCADE/.test(mig.sql) && /UNIQUE INDEX[^;]+lower\(name\)/.test(mig.sql));
  for (const f of ["lib/xchart-pro/chart-grid.ts", "lib/xchart-pro/chart-store.ts", "app/api/charts/saved/route.ts", "components/chart/pro/charts-menu.tsx", "components/chart/pro/chart-cell.tsx", "components/chart/pro/use-saved-charts.ts"]) {
    const src = readFileSync(f, "utf8");
    assert.ok(!/\beval\s*\(|new Function\s*\(|dangerouslySetInnerHTML/.test(src), f);
  }
});

test("terminal wiring: grid, Charts menu, add/delete, and axis interactions in the engine", () => {
  const t = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  for (const s of ["<ChartsMenu", "<ChartCell", "addChart(setup", "removeChart(setup, 0)", "removeChart(setup, i + 1)", "gridTemplate(gridId)", "useSavedCharts()"]) assert.ok(t.includes(s), s);
  const e = readFileSync("components/chart/engine.ts", "utf8");
  assert.match(e, /kind: "timeAxis"/, "time axis stretches horizontally");
  assert.match(e, /pane\?: \{ id: string; min: number; max: number; h: number \}/, "indicator panes pan vertically");
  assert.match(e, /p\.y > this\.h - TIME_H\) \{\s*this\.fit\(\);/, "double-click on the time axis fits (horizontal auto)");
  assert.match(readFileSync("components/chart/pro/chart-cell.tsx", "utf8"), /<PriceChart/, "extra charts use the same chart (per-pane log\/auto)");
});
