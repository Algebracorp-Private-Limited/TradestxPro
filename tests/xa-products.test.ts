// XA.02: product registry, suite colours, financial colours, surfaces and original marks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { FINANCIAL_COLORS, MODULE_COLORS, SEMANTIC_COLORS, SUITE_COLORS, contrastRatio, mixHex } from "../lib/xchart-pro/tokens.ts";
import { MODULES_DELIVERED, READINESS_CLASSES, SUITE_PRODUCTS, SUITE_PRODUCT_BY_ID, productById, readinessLabel } from "../lib/xchart-suite/products.ts";
import { PRODUCT_MARKS, logoSvg } from "../lib/xchart-suite/logos.ts";

const ROOT = join(import.meta.dirname, "..");
const SPEC: [string, string, string][] = [
  ["xpredictor", "XPredictor", "#2563EB"], ["xwave", "XWave", "#7C3AED"], ["xtrend", "XTrend", "#059669"], ["xforecast", "XForecast", "#DB2777"],
  ["xscript", "XScript", "#4338CA"], ["xstrategy", "XStrategy", "#16A34A"], ["xquant", "XQuant", "#0F766E"], ["xmatrix", "XMatrix", "#0891B2"],
  ["xcycle", "XCycle", "#9333EA"], ["xflow", "XFlow", "#DC2626"], ["xrotation", "XRotation", "#D97706"],
];

test("XA.02 the eleven products, in order, with the specified colours", () => {
  assert.deepEqual(SUITE_PRODUCTS.map((p) => [p.id, p.name, p.colour]), SPEC);
  assert.deepEqual(Object.entries(SUITE_COLORS), SPEC.map(([, n, c]) => [n, c]));
  for (const p of SUITE_PRODUCTS) {
    assert.equal(p.route, `/charts/${p.id}`);
    assert.equal(p.entitlement.id, `xchart.suite.${p.id}`);
    assert.equal(p.entitlement.enforced, false, "DEC-1: no new restriction until the owner approves an entitlement matrix");
    assert.ok(p.tagline.length > 10 && p.tagline.length <= 80, `${p.id} tagline`);
    assert.ok(p.description.length > 40, `${p.id} description`);
    assert.ok(p.data.required.includes("ohlcv"), `${p.id} needs bars`);
    assert.equal(productById(p.id), p);
  }
  assert.equal(productById("nope"), null);
  assert.equal(Object.keys(SUITE_PRODUCT_BY_ID).length, 11);
});

test("XA.02 existing XChart PRO tokens are unchanged; financial colours keep their meaning", () => {
  // MODULE_COLORS stays as the B.02.12 test pins it; the suite adds a separate map.
  assert.equal(MODULE_COLORS.XFlow, "#DB2777");
  assert.equal(FINANCIAL_COLORS.bullish, SEMANTIC_COLORS.bullish);
  assert.equal(FINANCIAL_COLORS.bearish, SEMANTIC_COLORS.bearish);
  assert.equal(FINANCIAL_COLORS.entry, SEMANTIC_COLORS.entry);
  assert.deepEqual(Object.keys(FINANCIAL_COLORS), ["bullish", "bearish", "entry", "warning", "neutral", "advanced"]);
  const fc = Object.values(FINANCIAL_COLORS);
  assert.equal(new Set(fc).size, fc.length, "each financial meaning has its own colour");
  for (const c of fc) assert.ok(contrastRatio(c, "#FFFFFF") >= 3, `${c} on white`);
  // Text-level contrast for the meanings shown as text (warning, neutral) on white.
  assert.ok(contrastRatio(FINANCIAL_COLORS.warning, "#FFFFFF") >= 4.5);
  assert.ok(contrastRatio(FINANCIAL_COLORS.neutral, "#FFFFFF") >= 4.5);
});

test("XA.02 brand colours never carry financial meaning: suite engines and overlays may not import them", () => {
  // Several brand colours coincide with financial ones (XFlow red = bearish, XStrategy green = bullish, XPredictor
  // blue = entry). The rule is therefore structural: calculation code never reads SUITE_COLORS.
  const dirs = ["lib/xchart-pro/analytics", "lib/xchart-pro/studies", "lib/xchart-pro/flow", "lib/xchart-suite/engines"].filter((d) => existsSync(join(ROOT, d)));
  for (const d of dirs) for (const f of readdirSync(join(ROOT, d)).filter((x) => x.endsWith(".ts")))
    assert.doesNotMatch(readFileSync(join(ROOT, d, f), "utf8"), /SUITE_COLORS/, `${d}/${f}`);
});

test("XA.02 surfaces are opaque tints with readable text on both themes", () => {
  assert.equal(mixHex("#2563EB", "#FFFFFF", 0), "#FFFFFF");
  assert.equal(mixHex("#2563EB", "#FFFFFF", 1), "#2563EB");
  assert.throws(() => mixHex("blue", "#FFFFFF", 0.5));
  for (const p of SUITE_PRODUCTS) {
    assert.match(p.lightSurface, /^#[0-9A-F]{6}$/);
    assert.match(p.darkSurface, /^#[0-9A-F]{6}$/);
    assert.ok(contrastRatio("#0B0F17", p.lightSurface) >= 7, `${p.id} body text on light surface`);
    assert.ok(contrastRatio("#E5E7EB", p.darkSurface) >= 7, `${p.id} body text on dark surface`);
    assert.ok(contrastRatio(p.colour, p.lightSurface) >= 3, `${p.id} accent on light surface`);
    // White glyph on the coloured tile (non-text graphics, WCAG 1.4.11).
    assert.ok(contrastRatio("#FFFFFF", p.colour) >= 3, `${p.id} glyph on tile`);
  }
});

test("XA.02 marks: one per product, well-formed, original geometric glyphs", () => {
  assert.deepEqual(Object.keys(PRODUCT_MARKS), SPEC.map(([, n]) => n));
  for (const [, name] of SPEC) {
    const m = PRODUCT_MARKS[name as keyof typeof PRODUCT_MARKS];
    assert.ok(m.glyph.length >= 2 && m.meaning.length > 10, name);
    for (const g of m.glyph) {
      assert.match(g.d, /^M[\d.\s,MLHVCAZhvlzca\-]+$/i, `${name} path uses plain path commands`);
      for (const n of g.d.match(/-?\d+(\.\d+)?/g) ?? []) assert.ok(Math.abs(Number(n)) <= 24, `${name} inside the 24×24 grid`);
      if (g.opacity !== undefined) assert.ok(g.opacity > 0 && g.opacity <= 1);
    }
    const svg = logoSvg(name as keyof typeof PRODUCT_MARKS, 64);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="64" height="64" viewBox="0 0 24 24" role="img"/);
    assert.ok(svg.includes(`fill="${SUITE_COLORS[name as keyof typeof SUITE_COLORS]}"`));
    assert.ok(!/<image|<script|href=/i.test(svg), "no external or executable content");
  }
  assert.ok(logoSvg("XFlow", 24, 'a"<b').includes("a&quot;&lt;b"));
  const glyphs = Object.values(PRODUCT_MARKS).map((m) => m.glyph.map((g) => g.d).join("|"));
  assert.equal(new Set(glyphs).size, 11, "every mark is distinct");
});

test("XA.02 readiness matches the XA.01 register and is honest", () => {
  const reg = JSON.parse(readFileSync(join(ROOT, "docs/project/XA_IMPLEMENTATION_REGISTER.json"), "utf8")) as { products: { id: string; classificationCode: string; owningEngines: string[] }[]; engines: { id: string }[] };
  const engineIds = new Set(reg.engines.map((e) => e.id));
  for (const p of SUITE_PRODUCTS) {
    const r = reg.products.find((x) => x.id === p.id)!;
    assert.equal(p.readiness.code, r.classificationCode, `${p.id} readiness = register`);
    assert.deepEqual([...p.engines].sort(), [...r.owningEngines].sort(), `${p.id} engines = register`);
    for (const e of p.engines) assert.ok(engineIds.has(e));
    assert.ok(p.readiness.code in READINESS_CLASSES);
    // A product is only "Available" once its module engine has shipped (XA.06).
    assert.equal(readinessLabel(p) === "Available", MODULES_DELIVERED.includes(p.id), p.id);
    assert.notEqual(readinessLabel(p), "Operational");
    for (const [k, v] of Object.entries(p.delivered)) if (v) {
      if (k === "workspace") assert.ok(existsSync(join(ROOT, `app/(terminal)/charts/${p.id}/page.tsx`)), `${p.id} workspace route exists`);
      if (k === "landing") assert.ok(existsSync(join(ROOT, "app/(terminal)/charts/suite/page.tsx")));
    }
  }
  // Copy must not promise outcomes.
  const copy = SUITE_PRODUCTS.flatMap((p) => [p.tagline, p.description, p.readiness.summary, ...p.readiness.limitations]).join(" ");
  assert.doesNotMatch(copy, /guarantee(d|s)? (profit|returns)|accura(te|cy) of \d|win rate of|\d+% (accurate|success)|Pine|MTPredictor|RRG|astrolog/i);
});

test("XA.02 the suite registry stays SDK-clean", () => {
  for (const f of ["lib/xchart-suite/products.ts", "lib/xchart-suite/logos.ts"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    assert.doesNotMatch(src, /from "(next|react)|@\/lib\/db|process\.env|brokers\/|xalgo|intelligence\/ai/, f);
  }
});
