/**
 * App-level browser tests in Chromium, Firefox and WebKit (4.1A.1.6): the production build of the site,
 * served by `next start`, without a database (public pages must not need one).
 *   APP_BASE_URL=http://localhost:3000 XCHART_BROWSER=firefox node --test --experimental-strip-types tests/app-browser.test.ts
 * - Skips when APP_BASE_URL is unset or the browser is missing; with APP_REQUIRE_BROWSER=1 (CI) it fails instead.
 * Checks: public pages load with no uncaught script errors or console errors and show their content; the
 * XChart demo draws on its canvas; signed-out visitors to protected pages (the admin-only Options Agent,
 * the readiness dashboard, markets) are redirected to /login and see no protected content.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ENGINE = (process.env.XCHART_BROWSER ?? "chromium") as "chromium" | "firefox" | "webkit";
const BASE = process.env.APP_BASE_URL?.replace(/\/+$/, "") ?? "";
const REQUIRED = process.env.APP_REQUIRE_BROWSER === "1";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
let pw: Any = null;
try {
  pw = require("playwright");
} catch {
  /* reported below */
}

async function open(t: { skip: (m: string) => void }): Promise<Any | null> {
  const unavailable = (why: string) => {
    if (REQUIRED) throw new Error(`Mandatory app browser tests cannot run: ${why}`);
    t.skip(why);
    return null;
  };
  if (!BASE) return unavailable("APP_BASE_URL is not set (start the app with `next start` first)");
  if (!pw) return unavailable("playwright is not installed");
  try {
    return await pw[ENGINE].launch();
  } catch (e) {
    return unavailable(`${ENGINE} could not start: ${(e as Error).message.split("\n")[0]}`);
  }
}

/** Visits a path, collecting uncaught errors and console errors. */
async function visit(browser: Any, path: string) {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(`pageerror: ${e.message}`));
  // Scripts that fail to load leave a page rendered but inert, with no script error: report them.
  // Requests the browser itself cancelled (prefetches abandoned when the page closes or navigates) are not failures.
  page.on("requestfailed", (r: Any) => {
    const why = r.failure()?.errorText ?? "?";
    if (/ABORTED|cancel/i.test(why) || /[?&]_rsc=/.test(r.url())) return;
    if (["script", "stylesheet", "fetch", "xhr"].includes(r.resourceType())) errors.push(`requestfailed: ${r.url()} (${why})`);
  });
  page.on("console", (m: Any) => {
    // Resource 404s for optional assets are reported by the response check, not here.
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`);
  });
  const res = await page.goto(BASE + path, { waitUntil: "load" });
  return { page, res, errors };
}

const PUBLIC = [
  { path: "/", text: /XChart|Trade|market/i },
  { path: "/login", text: /sign in|log in|email/i },
  { path: "/signup", text: /sign up|create|email/i },
  { path: "/disclaimer", text: /disclaimer|not investment advice|risk/i },
  { path: "/developers", text: /developer|API/i },
  { path: "/developers/xchart", text: /XChart/i },
];

test(`[${ENGINE}] public pages render without errors`, async (t) => {
  const browser = await open(t);
  if (!browser) return;
  try {
    for (const p of PUBLIC) {
      const { page, res, errors } = await visit(browser, p.path);
      assert.equal(res.status(), 200, `${p.path} status`);
      assert.ok((await page.title()).length > 0, `${p.path} has a title`);
      assert.match(await page.locator("body").innerText(), p.text, `${p.path} shows its content`);
      assert.deepEqual(errors, [], `${p.path} has no script errors`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test(`[${ENGINE}] the XChart demo draws on its canvas`, async (t) => {
  const browser = await open(t);
  if (!browser) return;
  try {
    const { page, res, errors } = await visit(browser, "/xchart-demo");
    assert.equal(res.status(), 200);
    // Wait until some canvas has non-transparent pixels (no visibility heuristics: they differ by engine).
    const painted = await page.waitForFunction(() => {
      for (const c of Array.from(document.querySelectorAll("canvas"))) {
        const ctx = (c as HTMLCanvasElement).getContext("2d");
        if (!ctx || !c.width || !c.height) continue;
        const d = ctx.getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4 * 97) if (d[i] > 0) n++;
        if (n > 20) return true;
      }
      return false;
    }, undefined, { timeout: 15_000 }).then(() => true, () => false);
    const seen = await page.evaluate(() => Array.from(document.querySelectorAll("canvas")).map((c) => `${c.width}x${c.height} css ${Math.round(c.getBoundingClientRect().width)}x${Math.round(c.getBoundingClientRect().height)} 2d=${!!c.getContext("2d")}`));
    assert.ok(painted, `a canvas has painted pixels. Canvases: ${JSON.stringify(seen)}; page errors: ${JSON.stringify(errors)}`);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test(`[${ENGINE}] protected pages redirect signed-out visitors to login`, async (t) => {
  const browser = await open(t);
  if (!browser) return;
  try {
    for (const path of ["/agent", "/admin", "/admin/readiness", "/admin/database", "/agent/xintelligence/discovery", "/admin/chart-reference", "/admin/data-capabilities", "/agent/archive", "/agent/xintelligence", "/agent/xintelligence/market", "/agent/xintelligence/technical", "/agent/xintelligence/fundamentals", "/agent/xintelligence/equity", "/agent/xintelligence/futures", "/agent/xintelligence/options", "/agent/xintelligence/commodity", "/agent/xintelligence/forex", "/agent/xintelligence/crypto", "/agent/xintelligence/cross-asset", "/agent/xintelligence/strategy", "/agent/xintelligence/xrisk", "/agent/xintelligence/monitor", "/agent/xintelligence/centre", "/agent/xintelligence/chat", "/agent/xintelligence/journal", "/agent/xalgo", "/admin/compliance", "/admin/monitor", "/markets", "/ai-intelligence/equity"]) {
      const { page } = await visit(browser, path);
      assert.match(new URL(page.url()).pathname, /^\/login/, `${path} redirects to /login`);
      const body = await page.locator("body").innerText();
      assert.doesNotMatch(body, /Production readiness|Conviction \d+\+ ideas|Options Agent/i, `${path}: no protected content`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
