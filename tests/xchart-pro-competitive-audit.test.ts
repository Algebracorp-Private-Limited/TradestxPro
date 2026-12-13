/**
 * B.31 competitive feature audit: every claim in lib/xchart-pro/competitive-audit.ts is checked against the code and
 * the implementation register, and the generated document must match the data.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { COMPETITIVE_AUDIT, auditSummary, expandPackages, renderAuditMarkdown, usesForStudy } from "../lib/xchart-pro/competitive-audit.ts";
import { ADVANCED_STUDIES, BOTTOM_PANEL, PATTERN_CATEGORIES, RIGHT_PANEL, TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

const SPEC_ORDER = [
  "Deep Frame Engine", "Deep Trades Reversal", "Deep Radar", "Deep V Tracker 2.0", "Deep Flow", "Deep Zones",
  "DeepGamma Institutional", "DeepGamma Prime", "DeepGamma Chain", "Deep NQ Effort by Fabervaale", "Deep Trades", "Deep V-Tracker", "Pattern Builder & Auto-Backtester",
  "Big Trades", "Multi-year historical data", "All Orderflow Indicators", "Deep Replay", "Advanced DOM", "Demo Trading", "Portfolio Risk Manager", "Trade Copier — Beta", "Deep Templates", "24/7 Support", "Freeze Feature",
  "AI Assistant and monthly token allocation", "Deeptrader Cup", "Orderflow Mastery Course", "Discord community", "Profile Framing Sessions", "Weekly market levels",
];
const register = JSON.parse(readFileSync("docs/project/XCHART_IMPLEMENTATION_REGISTER.json", "utf8")) as { packages: { id: string; status: string }[] };
const pkgStatus = new Map(register.packages.map((p) => [p.id, p.status]));
const DONE = new Set(["TESTED", "MERGED", "DEPLOYED", "VALIDATED"]);
const activeActions = new Set<string>();
for (const m of TOP_MENUS) {
  if (m.status === "active" && m.action) activeActions.add(m.action);
  for (const i of m.items) if (i.status === "active" && i.action) activeActions.add(i.action);
}
for (const p of [...PATTERN_CATEGORIES, ...ADVANCED_STUDIES, ...RIGHT_PANEL, ...BOTTOM_PANEL]) if (p.status === "active" && p.action) activeActions.add(p.action);

test("all 30 features, in the specification's order, with every B.01.3 field filled", () => {
  assert.deepEqual(COMPETITIVE_AUDIT.map((e) => e.name), SPEC_ORDER);
  COMPETITIVE_AUDIT.forEach((e, i) => {
    assert.equal(e.n, i + 1);
    for (const k of ["publicPurpose", "unverified", "dataNote", "publicMethodology", "proposal", "feasibility"] as const) assert.ok(e[k].trim().length > 3, `${e.name}: ${k}`);
    assert.ok(e.sources.length && e.sources.every((s) => s.startsWith("https://www.deepcharts.com/")), `${e.name}: official sources only`);
    assert.ok(e.verified.length && e.acceptance.length, e.name);
    assert.ok(e.equivalent.summary.length > 3, e.name);
  });
  const s = auditSummary();
  assert.equal(Object.values(s).reduce((a, b) => a + b, 0), 30);
});

test("every claimed equivalent can be opened today and is implemented by a tested package", () => {
  for (const e of COMPETITIVE_AUDIT) {
    for (const p of e.equivalent.paths) assert.ok(existsSync(p), `${e.name}: ${p} missing`);
    for (const u of e.equivalent.uses) {
      if (u.action) {
        assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes(u.action), `${e.name}: ${u.action}`);
        assert.ok(activeActions.has(u.action), `${e.name}: ${u.action} is not an active menu entry`);
      } else {
        assert.ok(u.href, `${e.name}: a use needs an action or a route`);
        assert.ok(existsSync(`app/(terminal)${u.href}/page.tsx`), `${e.name}: route ${u.href} missing`);
      }
    }
    for (const p of e.equivalent.packages) assert.ok(p === "B.31" || DONE.has(pkgStatus.get(p) ?? ""), `${e.name}: ${p} is ${pkgStatus.get(p)}`);
    if (e.status === "equivalent" || e.status === "partial") assert.ok(e.equivalent.uses.length > 0, `${e.name}: ${e.status} without anything to open`);
    if (["planned", "blocked-data", "excluded"].includes(e.status)) assert.equal(e.equivalent.uses.length, 0, `${e.name}: ${e.status} must not point at a live feature`);
  }
});

test("packages, data and governance statements are consistent", () => {
  for (const e of COMPETITIVE_AUDIT) {
    for (const p of expandPackages([...e.packages, ...e.dependencies])) assert.ok(pkgStatus.has(p), `${e.name}: unknown package ${p}`);
    if (e.status === "blocked-data") assert.ok(["not-found", "unverified"].includes(e.data), `${e.name}: blocked but data is ${e.data}`);
    if (e.status === "non-software" || e.status === "excluded") assert.equal(e.packages.length, 0, e.name);
    const text = JSON.stringify(e);
    const stripped = text.replace(/never claimed to reproduce|No claim of reproducing|Nothing here claims to reproduce/gi, "");
    assert.ok(!/reproduc\w*\s+(the\s+)?(deepcharts|competitor|proprietary)/i.test(stripped), `${e.name}: reproduction claim`);
    if (/dealer positioning/i.test(text)) assert.match(text, /(never|not) (presented as actual )?dealer positioning|not dealer positioning/i, `${e.name}: dealer positioning must be negated`);
    if (!["non-software", "excluded"].includes(e.status) && e.n !== 12 && e.n !== 15) assert.match(e.proposal, /original/i, `${e.name}: proposal must be an original methodology`);
  }
  const copier = COMPETITIVE_AUDIT.find((e) => e.name.startsWith("Trade Copier"))!;
  assert.equal(copier.status, "excluded");
  assert.deepEqual(expandPackages(["B.34–B.36", "B.38"]), ["B.34", "B.35", "B.36", "B.38"]);
});

test("the product UI uses module names, never the competitor's, and Advanced Studies point at real equivalents", () => {
  const ui = [readFileSync("components/chart/pro/workspace-ui.tsx", "utf8"), readFileSync("lib/xchart-pro/workspace.ts", "utf8"), readFileSync("components/chart/chart-terminal.tsx", "utf8")].join("\n");
  assert.ok(!/deepcharts|deep ?gamma|deep ?flow|fabervaale/i.test(ui));
  const studies = new Set(ADVANCED_STUDIES.map((s) => s.id));
  for (const e of COMPETITIVE_AUDIT) if (e.study) assert.ok(studies.has(e.study), `${e.name}: unknown study ${e.study}`);
  assert.deepEqual(usesForStudy("xframe").map((u) => u.action), ["xframe", "xvolume"]);
  assert.deepEqual(usesForStudy("xflowmom").map((u) => u.action), ["xflowmom"]);
  assert.equal(usesForStudy("xtrade").length, 0, "blocked studies offer nothing");
  for (const id of ["order-flow", "liquidity"]) {
    const m = TOP_MENUS.find((x) => x.id === id)!;
    assert.equal(m.status, "planned");
    assert.ok(m.items.length >= 3 && m.items.every((i) => i.status === "planned"), `${id}: itemised, all planned`);
  }
  assert.match(readFileSync("components/chart/pro/workspace-ui.tsx", "utf8"), /PATTERN_CATEGORIES\.map\(\(p\) => <ItemRow key=\{p\.id\} item=\{p\} onAction=\{onAction\} \/>\)/, "pattern categories run their actions");
});

test("the audit document is generated from the data and up to date", () => {
  assert.equal(readFileSync("docs/project/XCHART_DEEPCHARTS_AUDIT.md", "utf8"), renderAuditMarkdown() + "\n");
});
