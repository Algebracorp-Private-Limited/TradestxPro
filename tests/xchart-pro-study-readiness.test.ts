// B.51 — proprietary study competitive assessment, component by component.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  STUDY_READINESS, STUDY_ASSESSMENT_EVIDENCE, readinessSummary, readinessLine, renderReadinessMarkdown, studyReadiness,
} from "../lib/xchart-pro/study-readiness.ts";
import { DATA_FIELDS } from "../lib/xchart-pro/data-capability.ts";
import { COMPETITIVE_AUDIT } from "../lib/xchart-pro/competitive-audit.ts";
import { ADVANCED_STUDIES } from "../lib/xchart-pro/workspace.ts";

// The component lists of the B.01.4 specification, verbatim in order.
const SPEC: Record<string, string[]> = {
  xframe: ["Session volume-profile distribution", "Point of control", "VAH and VAL", "Opening location", "Value-area migration", "Acceptance and rejection", "Statistical directional bias", "Historical bias persistence", "Conditional price ranges", "Historical outcome distributions", "Multi-session framing", "Multi-timeframe framing", "Volatility-adjusted levels", "Conditional scenario projections"],
  xreversal: ["Large trade events", "Absorption", "Delta divergence", "Volume exhaustion", "Failed breakout", "OI reversal", "Liquidity withdrawal", "Candlestick confirmation", "Gamma concentration", "Reversal formation", "Reversal confirmation", "Invalidation", "Conditional targets"],
  xradar: ["Buying pressure", "Selling pressure", "Relative volume", "OI expansion", "OI contraction", "Liquidity strength", "Trend strength", "Volatility regime", "Gamma concentration", "Abnormal activity", "Cross-instrument ranking", "Historical percentile ranking", "Signal conflict detection", "Market-wide alerts"],
  xvtracker: ["Significant volume clusters", "Persistent zones", "Migration", "Imbalance", "Accumulation", "Exhaustion", "Untested POC", "Zone lifecycle", "Multi-timeframe clusters", "OI-confirmed zones"],
  xflowmom: ["Trade arrival rate", "Aggressive buy volume", "Aggressive sell volume", "Delta velocity", "Delta acceleration", "Price impact", "Flow persistence", "Flow reversal", "Spread expansion", "Liquidity withdrawal", "Short-term volatility", "Conditional entry and exit", "Time-based invalidation"],
  xsmartzones: ["Market structure", "Supply and demand", "Volume profile", "Order-flow imbalance", "Liquidity concentration", "Open interest", "Modelled GEX", "Anchored VWAP", "Fibonacci confluence", "Previous-session levels", "Multi-timeframe confirmation"],
  xeffort: ["Volume-adjusted price efficiency", "Price movement per unit volume", "Delta efficiency", "OI-adjusted movement", "Liquidity resistance", "Aggression vs movement", "Absorption proxies", "Historical efficiency percentiles"],
};
const PACKAGE: Record<string, string> = { xframe: "B.52", xreversal: "B.53", xradar: "B.54", xvtracker: "B.55", xflowmom: "B.56", xsmartzones: "B.57", xeffort: "B.58" };

const fields = new Map(DATA_FIELDS.map((f) => [f.id, f]));
const LIVE = new Set(["integrated", "partial"]);

test("every B.01.4 study and component is assessed, in specification order", () => {
  assert.deepEqual(STUDY_READINESS.map((s) => s.study), Object.keys(SPEC));
  for (const s of STUDY_READINESS) {
    assert.deepEqual(s.components.map((c) => c.name), SPEC[s.study], s.study);
    assert.equal(s.package, PACKAGE[s.study]);
    const menu = ADVANCED_STUDIES.find((m) => m.id === s.study);
    assert.ok(menu, `${s.study} is in the Advanced Studies menu`);
    // Planned studies name their package; a built study is an active menu action instead.
    if (menu.status === "planned") assert.equal(menu.package, s.package);
    else assert.equal(menu.action, s.study);
    assert.equal(new Set(s.components.map((c) => c.id)).size, s.components.length, `${s.study}: duplicate component ids`);
    assert.deepEqual([...s.buildOrder].sort(), s.components.map((c) => c.id).sort(), `${s.study}: build order covers each component once`);
    for (const n of s.audit) assert.equal(COMPETITIVE_AUDIT.find((e) => e.n === n)?.packages.includes(s.package), true, `${s.study}: audit entry ${n} names ${s.package}`);
    assert.ok(s.validation.length >= 2 && s.risks.length >= 1 && s.requirements.length >= 4);
  }
  assert.equal(readinessSummary(STUDY_READINESS.flatMap((s) => s.components)).components, 83);
});

test("every referenced engine file and export exists", () => {
  for (const s of STUDY_READINESS) {
    for (const c of s.components) {
      if (c.engine !== "new") assert.ok(c.engines.length > 0, `${s.study}/${c.id}: ${c.engine} needs an engine`);
      for (const e of c.engines) {
        assert.ok(existsSync(e.path), `${e.path} exists`);
        const src = readFileSync(e.path, "utf8");
        for (const x of e.exports) {
          const re = e.path.endsWith(".py") ? new RegExp(`^def ${x}\\(`, "m") : new RegExp(`^export (async )?(function|const) ${x}\\b`, "m");
          assert.match(src, re, `${e.path} exports ${x}`);
        }
      }
    }
  }
});

test("data claims agree with the B.32 data-capability register", () => {
  for (const s of STUDY_READINESS) {
    for (const c of s.components) {
      const where = `${s.study}/${c.id}`;
      assert.ok(c.fields.length > 0, where);
      for (const id of c.fields) assert.ok(fields.has(id), `${where}: unknown data field ${id}`);
      const statuses = c.fields.map((id) => fields.get(id)!.integration.status);
      if (c.data === "live" || c.data === "approximate") assert.ok(statuses.every((x) => LIVE.has(x)), `${where}: ${c.data} but needs ${c.fields.join(",")}`);
      else assert.ok(statuses.some((x) => !LIVE.has(x)), `${where}: ${c.data} but every field is integrated`);
      if (c.data !== "live") assert.ok(c.limit && c.limit.length > 20, `${where}: ${c.data} needs a limit`);
      if (c.data === "file") assert.match(c.limit!, /file|recording/i, `${where}: says which file`);
    }
  }
  // XFlow Momentum needs trade-level data throughout: it must not be described as live.
  assert.ok(studyReadiness("xflowmom")!.components.every((c) => c.data === "file"));
});

test("governance: original methodology, no competitor names, no probabilities, gamma is modelled", () => {
  const text = JSON.stringify(STUDY_READINESS);
  assert.doesNotMatch(text, /deep ?charts|deep (frame|radar|flow|zones|trades|v-?tracker|nq)|fabervaale/i, "competitor names stay in the evidence block");
  assert.doesNotMatch(text, /reproduc|replicat|clone of/i);
  assert.doesNotMatch(text, /probability of|win rate|% chance/i);
  assert.doesNotMatch(text, /institutional (buyer|seller|participant)|smart money|dealers? (are|is) (long|short)/i);
  for (const s of STUDY_READINESS) {
    for (const c of s.components) {
      if (/gamma|gex/i.test(c.name)) assert.match(c.limit ?? "", /not dealer positioning/, `${s.study}/${c.id}`);
    }
    assert.ok(s.requirements.some((r) => /never a probability/.test(r)), s.study);
  }
  assert.match(STUDY_ASSESSMENT_EVIDENCE.method, /No account, trial, premium area/);
  assert.match(STUDY_ASSESSMENT_EVIDENCE.conclusion, /original TradestXPro methodology/);
});

test("menu readiness line and generated document are current", () => {
  assert.equal(readinessLine("xflowmom"), "9 of 13 components have an engine · 13 need a loaded trades or depth file");
  assert.equal(readinessLine("xgamma-chain"), null);
  assert.equal(readFileSync("docs/project/XCHART_STUDY_READINESS.md", "utf8"), renderReadinessMarkdown() + "\n");
  const ui = readFileSync("components/chart/pro/workspace-ui.tsx", "utf8");
  assert.match(ui, /readinessLine\(s\.id\)/);
  assert.match(ui, /data-testid=\{`readiness-\$\{s\.id\}`\}/);
});
