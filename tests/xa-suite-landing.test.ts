// XA.03 XChart Suite landing page and navigation: context helpers, nav group, routes and honest copy.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_RECENT, displaySymbol, pushRecent, readContext, sanitizeRecent, validSymbol, validTf, withContext } from "../lib/xchart-suite/context.ts";
import { MODULES_DELIVERED, PRO_ROUTE, SUITE_PRODUCTS, SUITE_ROUTE, productById, readinessLabel } from "../lib/xchart-suite/products.ts";
import { MODULE_ENGINES } from "../lib/xchart-suite/engines/index.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const params = (q: string) => new URLSearchParams(q);

test("context: only valid symbols and timeframes travel between suite pages", () => {
  assert.ok(validSymbol("NSE:RELIANCE") && validSymbol("NSEIDX:NIFTY 50"));
  for (const bad of ["", "javascript:alert(1)", "<script>", "x".repeat(200), 12, null]) assert.equal(validSymbol(bad), false, String(bad));
  assert.ok(validTf("1D") && !validTf("7Q"));
  assert.deepEqual(readContext(params("symbol=NSE%3AINFY&tf=1D")), { symbol: "NSE:INFY", tf: "1D" });
  assert.deepEqual(readContext(params("symbol=%3Cscript%3E&tf=zz")), { symbol: null, tf: null });
  assert.equal(withContext("/charts/xwave", { symbol: "NSE:INFY", tf: "1D" }), "/charts/xwave?symbol=NSE%3AINFY&tf=1D");
  assert.equal(withContext("/charts/xwave", { symbol: null, tf: "1D" }), "/charts/xwave?tf=1D");
  assert.equal(withContext("/charts", { symbol: "bad<", tf: null }), "/charts");
  assert.equal(displaySymbol("NSEIDX:NIFTY 50"), "NIFTY 50");
});

test("recent instruments: deduplicated, newest first, capped, and junk dropped", () => {
  let list = sanitizeRecent("not json array");
  assert.deepEqual(list, []);
  for (let i = 0; i < 12; i++) list = pushRecent(list, `NSE:S${i}`, "1D", 1000 + i);
  assert.equal(list.length, MAX_RECENT);
  assert.equal(list[0].symbol, "NSE:S11");
  list = pushRecent(list, "NSE:S5", "1W", 5000);
  assert.equal(list[0].symbol, "NSE:S5");
  assert.equal(list.filter((r) => r.symbol === "NSE:S5").length, 1);
  assert.deepEqual(sanitizeRecent([{ symbol: "<x>", at: 1 }, { symbol: "NSE:A", tf: "bogus", at: 2 }, "x"]), [{ symbol: "NSE:A", tf: null, at: 2 }]);
});

test("routes: the landing page and one product route exist; XChart PRO stays at /charts", () => {
  assert.equal(SUITE_ROUTE, "/charts/suite");
  assert.equal(PRO_ROUTE, "/charts");
  assert.ok(existsSync(join(ROOT, "app/(terminal)/charts/page.tsx")), "XChart PRO keeps /charts");
  assert.ok(existsSync(join(ROOT, "app/(terminal)/charts/suite/page.tsx")));
  // XA.04: one static route per product, all rendering the shared workspace (no catch-all route).
  assert.equal(existsSync(join(ROOT, "app/(terminal)/charts/[product]/page.tsx")), false);
  assert.equal(productById("suite"), null, "the static suite route is not a product id");
  for (const p of SUITE_PRODUCTS) {
    assert.equal(p.route, `/charts/${p.id}`);
    assert.ok(p.delivered.landing, `${p.id} is on the landing page`);
    assert.equal(p.delivered.workspace, true, "workspace delivered in XA.04");
    // XA.06: a module counts as delivered only when its engine is registered (and nothing else is claimed).
    assert.equal(p.delivered.module, MODULES_DELIVERED.includes(p.id) && !!MODULE_ENGINES[p.id], `${p.id}: module delivered only with an engine`);
    assert.match(read(`app/(terminal)/charts/${p.id}/page.tsx`), new RegExp(`<WorkspacePage id="${p.id}" />`));
    assert.ok(p.today.length > 0 && p.missing.length > 0, `${p.id} says what exists and what is missing`);
  }
});

test("navigation: an XChart Suite group with Overview, XChart PRO and the eleven products", async () => {
  const src = read("components/terminal-nav.tsx");
  assert.match(src, /href: "\/charts\/suite", label: "XChart Suite"/);
  assert.match(src, /href: "\/charts", label: "XChart PRO", icon: "[^"]*", sub: true/);
  assert.match(src, /SUITE_PRODUCTS\.map\(\(p\) => \(\{ href: p\.route, label: p\.name, icon: "", sub: true, logo: p\.name, mobile: false/);
  assert.match(src, /href === "\/charts" \? path === "\/charts"/, "XChart PRO is not highlighted on product pages");
  assert.match(src, /links\.filter\(\(l\) => l\.mobile !== false\)/, "products stay out of the mobile tab bar");
  // NAME-1: the owner-only XIntelligence page no longer shares a name with the XStrategy product.
  assert.match(src, /"\/agent\/xintelligence\/strategy", label: "XIntelligence strategy"/);
  assert.doesNotMatch(src, /label: "XStrategy"/);
  assert.doesNotMatch(src, /label: "Charts"/);
});

test("landing and product pages: honest status, no unverified claims, entitlement not silently enforced or unlocked", () => {
  const landing = read("components/chart/suite/suite-landing.tsx");
  const product = read("components/chart/suite/workspace-page.tsx") + read("components/chart/suite/workspace.tsx") + read("components/chart/suite/workspace-panels.tsx");
  const home = read("app/page.tsx");
  // "Available" only once a module engine has shipped; "Operational" only after production verification (S1).
  for (const p of SUITE_PRODUCTS) {
    assert.equal(readinessLabel(p) === "Available", !!MODULE_ENGINES[p.id] && p.readiness.code !== "S1", p.id);
    assert.equal(readinessLabel(p) === "Operational", false, `${p.id}: no product is production verified yet`);
  }
  // Status labels come from the registry, never hard-coded.
  assert.match(landing, /<ReadinessBadge p=\{p\}/);
  assert.match(home, /readinessLabel\(p\)/);
  assert.match(product, /Arrives with the module/);
  const copy = [landing, product, ...SUITE_PRODUCTS.flatMap((p) => [...p.today, ...p.missing])].join("\n");
  assert.doesNotMatch(copy, /guarantee(d|s)? (profit|returns)|\d+% (accurate|success)|win rate of|Pine|MTPredictor|RRG|astrolog|ENG-[A-Z]/i);
  assert.doesNotMatch(copy, /\b(buy|sell) (now|signal for you)\b|recommend(ed|ation)s? for you/i);
  // User-facing copy avoids internal names (engine codes, languages, audit classes).
  const userCopy = SUITE_PRODUCTS.flatMap((p) => [p.readiness.summary, ...p.readiness.limitations, ...p.today, ...p.missing]).join("\n");
  assert.doesNotMatch(userCopy, /TypeScript|Python|\bIDE\b|owner-only|quant engine|ENG-|Cloud Run/);
  assert.doesNotMatch(landing, /READINESS_CLASSES/, "audit classes are not shown to users");
  // Access: shown, not enforced (owner decision DEC-1 pending) and no price or plan change.
  assert.match(landing, /open on every plan while plan access is being finalised/);
  assert.match(landing, /Prices are unchanged/);
  assert.doesNotMatch(read("lib/xchart-suite/products.ts"), /enforced: true/);
  // The stale "22 indicators" copy is gone.
  assert.doesNotMatch(read("app/algo-trading/page.tsx"), /22 indicators/);
});

test("theme: suite pages default to light only when the user has not chosen a theme", () => {
  const layout = read("app/layout.tsx");
  assert.match(layout, /if\(t==="light"\|\|t==="dark"\)document\.documentElement\.dataset\.theme=t/);
  assert.match(read("components/theme-toggle.tsx"), /dataset\.theme = next \? "light" : "dark"/);
  const css = read("app/globals.css");
  assert.match(css, /html:not\(\[data-theme\]\) \.suite-default-light \{/);
  assert.match(read("components/chart/suite/suite-ui.tsx"), /suite-default-light/);
});

test("XChart PRO: recent instruments are recorded and ?saved= opens a saved chart", () => {
  const src = read("components/chart/chart-terminal.tsx");
  assert.match(src, /localStorage\.setItem\(RECENT_KEY, JSON\.stringify\(pushRecent\(sanitizeRecent/);
  assert.match(src, /const savedParam = params\.get\("saved"\)/);
  assert.match(src, /savedCharts\.list\.find\(\(x\) => x\.id === savedParam\)/);
});
