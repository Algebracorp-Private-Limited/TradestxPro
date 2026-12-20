// Browser audit of the XChart PRO chart page: every drawing-rail tool, every indicator, every top-menu item and every
// quick-toolbar button is exercised in a real browser and the observed result is written to
// lib/xchart-pro/reference/browser-audit.json, which the owner-only chart reference page reads.
//
// It needs a running app and a signed-in session cookie (use a synthetic test user on a scratch database, never a
// production account):
//
//   node --experimental-strip-types scripts/xchart-browser-audit.ts <base-url> <file-with-session-token> [symbol]
//
// What counts as "works": the tool or indicator was selected, and the chart canvas visibly changed after drawing it
// or adding it. A planned (disabled) item is recorded with the reason the app itself shows. Nothing is inferred from
// an icon being present.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { TOOL_REGISTRY } from "../lib/xchart-pro/registry.ts";
import { CHART_INDICATORS } from "../lib/ta/chart-catalog.ts";
import { DRAWING_GROUPS } from "../lib/xchart-pro/workspace.ts";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright") as typeof import("playwright");

const [base = "http://localhost:3994", tokenFile, symbol = "NSE:RELIANCE", sectionArg = "drawing,indicators,menus,quick"] = process.argv.slice(2);
/** Sections to run; the others are kept from the existing audit file (so one section can be re-run on its own). */
const RUN = new Set(sectionArg.split(","));
if (!tokenFile) throw new Error("usage: xchart-browser-audit.ts <base-url> <token-file> [symbol]");
const TOKEN = readFileSync(tokenFile, "utf8").trim();
const OUT = new URL("../lib/xchart-pro/reference/browser-audit.json", import.meta.url);
const previous = (() => { try { return JSON.parse(readFileSync(OUT, "utf8")); } catch { return null; } })();

/** `unavailable` lists the app's own API calls that answered `status: "unavailable"` (the feature's data source is missing). */
type Row = { id: string; label: string; group?: string; result: "works" | "no-change" | "planned" | "error"; detail: string; unavailable?: string[] };
const out: { generatedAt: string; symbol: string; viewport: string; data: string; drawing: Row[]; indicators: Row[]; menus: Row[]; quick: Row[]; errors: string[] } = {
  generatedAt: new Date().toISOString(), symbol, viewport: "1440x900", data: "", drawing: [], indicators: [], menus: [], quick: [], errors: [],
};
for (const k of ["drawing", "indicators", "menus", "quick"] as const) if (!RUN.has(k) && previous?.[k]) out[k] = previous[k];

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies([{ name: "txp_session", value: TOKEN, url: base, httpOnly: true, sameSite: "Lax" }]);
const p = await ctx.newPage();
p.setDefaultTimeout(6000);
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
p.on("dialog", (d) => void d.accept());
p.on("pageerror", (e) => out.errors.push(String(e).slice(0, 300)));
/** API calls that failed since the last check (status ≥ 500 means the feature's backend is unavailable). */
const apiFailures: string[] = [];
p.on("response", (r) => { if (r.url().includes("/api/") && r.status() >= 500) apiFailures.push(`${r.status()} ${new URL(r.url()).pathname}`); });
/** API calls whose JSON body reported `status: "unavailable"` since the last check (structured, not matched from panel text). */
const apiUnavailable: string[] = [];
const pendingBodies: Promise<unknown>[] = [];
p.on("response", (r) => {
  if (!r.url().includes("/api/") || r.status() >= 400 || !(r.headers()["content-type"] ?? "").includes("json")) return;
  pendingBodies.push(r.json().then((b: { status?: string }) => { if (b && b.status === "unavailable") apiUnavailable.push(new URL(r.url()).pathname); }).catch(() => {}));
});
/** Waits for the bodies seen so far, then returns and clears the unavailable list. */
const takeUnavailable = async () => { await Promise.allSettled(pendingBodies.splice(0)); const u = [...new Set(apiUnavailable.splice(0))]; return u.length ? { unavailable: u } : {}; };
const load = async () => {
  await p.goto(`${base}/charts?symbol=${encodeURIComponent(symbol)}`, { waitUntil: "networkidle" });
  await p.waitForTimeout(2000);
};
await load();
out.data = (await p.locator("text=/End of day|Live|Delayed|Intraday/").first().innerText().catch(() => "unknown")).trim();

const save = () => writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
/** Closes a full-screen panel or dialog that a click opened; returns true when one was open. */
const closeOverlay = async () => {
  const overlay = p.locator("div.fixed.inset-0, [role=dialog]");
  if (!(await overlay.count())) return false;
  await p.keyboard.press("Escape");
  await p.waitForTimeout(200);
  const close = p.locator("div.fixed.inset-0, [role=dialog]").getByRole("button", { name: /^(Close|✕)$/ }).first();
  if (await p.locator("div.fixed.inset-0, [role=dialog]").count()) await close.click({ timeout: 1500 }).catch(() => {});
  if (await p.locator("div.fixed.inset-0, [role=dialog]").count()) await load();
  return true;
};
const canvas = () => p.locator("canvas").first();
const shot = async () => canvas().screenshot();
const changed = (a: Buffer, c: Buffer) => Buffer.compare(a, c) !== 0;
const rail = p.getByRole("toolbar", { name: "Drawing tools" });
const clearDrawings = async () => {
  await p.keyboard.press("Escape");
  const del = rail.getByRole("button", { name: /Delete all drawings/ });
  if (await del.isEnabled().catch(() => false)) await del.click().catch(() => {});
  await p.waitForTimeout(150);
};

// 1. Drawing rail: every slot in every group.
if (RUN.has("drawing")) {
const box = (await canvas().boundingBox())!;
const at = (fx: number, fy: number) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
const groups = rail.locator(":scope > div > button");
for (let gi = 1; gi < (await groups.count()); gi++) {
  const gb = groups.nth(gi);
  const group = (await gb.getAttribute("aria-label")) ?? `group ${gi}`;
  log("rail", group);
  await gb.scrollIntoViewIfNeeded();
  await gb.click();
  const menu = p.getByRole("menu", { name: group });
  const items = menu.getByRole("menuitemradio");
  const n = await items.count();
  const labels: { label: string; disabled: boolean; title: string }[] = [];
  for (let i = 0; i < n; i++) {
    const it = items.nth(i);
    labels.push({ label: (await it.innerText()).split("\n")[0].trim(), disabled: await it.isDisabled(), title: (await it.getAttribute("title")) ?? (await it.innerText()).split("\n").slice(1).join(" ") });
  }
  await p.keyboard.press("Escape");
  for (const [i, it] of labels.entries()) {
    if (it.disabled) {
      out.drawing.push({ id: `${group}#${i}`, label: it.label, group, result: "planned", detail: it.title || "Shown as planned in the menu" });
      continue;
    }
    await clearDrawings();
    const before = await shot();
    await gb.click();
    await menu.getByRole("menuitemradio").nth(i).click();
    await p.waitForTimeout(400);
    // The rail's own slot list maps the menu label to the tool id (display names differ from registry names).
    const toolId = DRAWING_GROUPS.find((g) => g.label === group)?.tools.find((t) => it.label.toLowerCase().startsWith(t.label.toLowerCase()))?.tool;
    const def = toolId ? TOOL_REGISTRY[toolId] : undefined;
    if (def) await p.waitForTimeout(100);
    let how = "selected (automatic tool runs on selection)";
    if (def) {
      if (def.anchors === "freehand") {
        const a = at(0.3, 0.3), c = at(0.5, 0.45);
        await p.mouse.move(a.x, a.y); await p.mouse.down(); await p.mouse.move(c.x, c.y, { steps: 12 }); await p.mouse.up();
        how = "freehand stroke";
      } else {
        const k = def.anchors === "multi" ? 4 : def.anchors;
        for (let j = 0; j < k; j++) {
          const q = at(0.25 + 0.1 * j, j % 2 ? 0.55 : 0.3);
          if (def.anchors === "multi" && j === k - 1) await p.mouse.dblclick(q.x, q.y);
          else await p.mouse.click(q.x, q.y);
          await p.waitForTimeout(60);
        }
        how = `${k} point(s) clicked`;
      }
      await p.waitForTimeout(250);
      if (def.editing.text && (await p.locator("input:focus, textarea:focus").count())) { await p.keyboard.type("audit"); await p.keyboard.press("Enter"); }
    }
    await p.keyboard.press("Escape");
    await p.waitForTimeout(250);
    const after = await shot();
    const notice = (await p.locator("[role=status], [role=alert]").allInnerTexts().catch(() => [])).join(" ").replace(/\s+/g, " ").slice(0, 200);
    out.drawing.push({ id: toolId ?? `${group}#${i}`, label: it.label, group, result: changed(before, after) ? "works" : "no-change", detail: `${how}; canvas ${changed(before, after) ? "changed" : "unchanged"}${notice ? `; notice: ${notice}` : ""}` });
  }
}
await clearDrawings();
save();

}

// 2. Indicators: add each through the picker, check the legend and the canvas, remove it again.
if (RUN.has("indicators")) {
log("indicators", CHART_INDICATORS.length);
for (const [di, d] of CHART_INDICATORS.entries()) {
  if (di % 25 === 0) log("indicator", di, d.id);
  const before = await shot();
  await p.getByRole("button", { name: /Indicators/ }).first().click();
  const dlg = p.getByRole("dialog", { name: "Indicators" });
  await dlg.getByRole("textbox", { name: "Search indicators" }).fill(d.name);
  const btn = dlg.getByRole("button", { name: new RegExp(`^${d.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(`) }).first();
  if (!(await btn.count())) {
    out.indicators.push({ id: d.id, label: d.name, result: "error", detail: "not listed in the indicator picker" });
    await p.keyboard.press("Escape");
    continue;
  }
  const legends = await p.locator(`button[aria-label^="Remove "]`).count();
  await btn.click();
  await p.waitForTimeout(500);
  const after = await shot();
  const added = (await p.locator(`button[aria-label^="Remove "]`).count()) > legends;
  out.indicators.push({ id: d.id, label: d.name, result: added && changed(before, after) ? "works" : added ? "no-change" : "error", detail: `${added ? "added to the legend" : "not added"}; canvas ${changed(before, after) ? "changed" : "unchanged"}` });
  const rm = p.locator(`button[aria-label="Remove ${d.id}"]`).last();
  if (await rm.count()) await rm.click();
  await p.waitForTimeout(120);
}

save();

}

// 3. Top menus: open each, click each enabled item once on a fresh page.
if (RUN.has("menus")) {
await load();
const menuButtons = p.locator('button[aria-haspopup="menu"]').filter({ hasNot: p.locator('[aria-label="Drawing tools"]') });
const menus: string[] = [];
for (let i = 0; i < (await menuButtons.count()); i++) {
  const m = menuButtons.nth(i);
  if (!(await m.isVisible()) || (await m.evaluate((e) => !!e.closest('[aria-label="Drawing tools"]')))) continue;
  const name = ((await m.getAttribute("aria-label")) ?? (await m.innerText())).replace("▾", "").trim();
  if (/Next\.js/.test(name)) continue;
  menus.push(name);
}
log("menus", menus.join(", "));
for (const name of menus) {
  const open = async () => {
    const m = p.locator('button[aria-haspopup="menu"]').filter({ hasText: name }).first();
    await m.scrollIntoViewIfNeeded();
    await m.click();
    await p.waitForTimeout(150);
    return p.getByRole("menu").last();
  };
  let menu = await open();
  const ITEMS = 'button, a, [aria-disabled="true"]';
  const items = menu.locator(ITEMS);
  const count = await items.count();
  const list: { label: string; disabled: boolean; extra: string }[] = [];
  for (let i = 0; i < count; i++) {
    const t = (await items.nth(i).innerText()).split("\n");
    list.push({ label: t[0].trim(), disabled: (await items.nth(i).isDisabled()) || (await items.nth(i).getAttribute("aria-disabled")) === "true", extra: t.slice(1).join(" ").trim() });
  }
  await p.keyboard.press("Escape");
  if (!count) out.menus.push({ id: name, label: name, group: name, result: "works", detail: "opens a control (no menu items)" });
  for (const [i, it] of list.entries()) {
    if (it.disabled) { out.menus.push({ id: `${name}#${i}`, label: it.label, group: name, result: "planned", detail: it.extra || "disabled in the menu" }); continue; }
    try {
    const errs = out.errors.length, url = p.url(), before = await shot();
    const textBefore = new Set((await p.locator("main").innerText()).split("\n"));
    apiFailures.length = 0;
    await takeUnavailable();
    menu = await open();
    let download = "";
    const onDownload = (d: { suggestedFilename(): string }) => { download = d.suggestedFilename(); };
    p.on("download", onDownload);
    let chooser = false;
    const onChooser = () => { chooser = true; };
    p.on("filechooser", onChooser);
    await menu.locator(ITEMS).nth(i).click().catch(() => {});
    await p.waitForTimeout(900);
    p.off("download", onDownload);
    p.off("filechooser", onChooser);
    const moved = p.url() !== url;
    const dialog = await p.locator("div.fixed.inset-0, [role=dialog]").count();
    const after = moved ? before : await shot().catch(() => before);
    const err = out.errors.length > errs;
    await p.waitForTimeout(apiFailures.length ? 0 : 1500);
    const fresh = moved ? [] : (await p.locator("main").innerText()).split("\n").map((l) => l.trim()).filter((l) => l && !textBefore.has(l));
    const panel = fresh.length >= 2 ? `opens a panel (${fresh.slice(0, 3).join(" · ").slice(0, 120)})` : "";
    const failed = [...new Set(apiFailures)].join(", ");
    const visible = moved || dialog > 0 || changed(before, after) || !!download || chooser || !!panel;
    out.menus.push({ id: `${name}#${i}`, label: it.label, group: name, ...(await takeUnavailable()), result: err || failed ? "error" : visible ? "works" : "no-change", detail: err ? out.errors.at(-1)! : failed ? `server returned ${failed}${panel ? `; ${panel}` : ""}` : download ? `downloads ${download}` : chooser ? "opens the file picker" : moved ? `opens ${new URL(p.url()).pathname}` : dialog ? "opens a dialog" : changed(before, after) ? "chart changed" : panel ? panel : "applied (no visible chart change)" });
    if (visible) await load();
    } catch (e) {
      out.menus.push({ id: `${name}#${i}`, label: it.label, group: name, result: "error", detail: String(e).split("\n")[0].slice(0, 200) });
      await load();
    }
    save();
  }
}

}

// 4. Quick analytical toolbar: toggle each button on and off.
if (RUN.has("quick")) {
log("quick toolbar");
await load();
const quick = p.getByRole("toolbar", { name: "Quick analytical toolbar" }).getByRole("button");
for (let i = 0; i < (await quick.count()); i++) {
  const q = quick.nth(i);
  const label = ((await q.getAttribute("aria-label")) ?? (await q.innerText())).trim();
  if (/customi[sz]e/i.test(label)) continue;
  if (await q.isDisabled()) { out.quick.push({ id: label, label, result: "planned", detail: (await q.getAttribute("title")) ?? "disabled" }); continue; }
  try {
    const before = await shot();
    await takeUnavailable();
    await q.scrollIntoViewIfNeeded();
    await q.click();
    await p.waitForTimeout(900);
    const note = (await p.locator("[role=status], [role=alert]").allInnerTexts().catch(() => [])).slice(0, 2).join(" · ").replace(/\s+/g, " ").slice(0, 220);
    const panel = await closeOverlay();
    const after = panel ? before : await shot();
    out.quick.push({ id: label, label, ...(await takeUnavailable()), result: panel || changed(before, after) ? "works" : "no-change", detail: `${panel ? "opens a panel" : `canvas ${changed(before, after) ? "changed" : "unchanged"}`}${note ? `; app says: ${note}` : ""}` });
    if (!panel) await q.click().catch(() => {});
  } catch (e) {
    out.quick.push({ id: label, label, result: "error", detail: String(e).split("\n")[0].slice(0, 200) });
    await load();
  }
  await p.waitForTimeout(200);
  save();
}

}

await b.close();
save();
const tally = (rows: Row[]) => rows.reduce<Record<string, number>>((a, r) => ((a[r.result] = (a[r.result] ?? 0) + 1), a), {});
console.log(JSON.stringify({ drawing: tally(out.drawing), indicators: tally(out.indicators), menus: tally(out.menus), quick: tally(out.quick), pageErrors: out.errors.length }));
