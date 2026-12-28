/**
 * Signed-in application tests in Chromium, Firefox and WebKit (4.1A.5.7): the production build, served by
 * `next start` against a local scratch database that this test seeds with synthetic users and sessions.
 * No real credentials: users are created directly in the scratch database with an unusable password hash, and
 * each gets a random session token (stored as its SHA-256, exactly as lib/auth.ts does on sign-in).
 *
 *   APP_BASE_URL=http://localhost:3000 APP_DATABASE_URL=<the app's DATABASE_URL, local only> \
 *   APP_ADMIN_EMAIL=<one address listed in the app's ADMIN_EMAILS> XCHART_BROWSER=chromium \
 *   node --test --experimental-strip-types tests/app-browser-signed-in.test.ts
 *
 * - Skips when APP_BASE_URL, APP_DATABASE_URL or APP_ADMIN_EMAIL is unset, or the browser is missing; with
 *   APP_REQUIRE_BROWSER=1 (CI) it fails instead.
 * - Refuses any database that is not on localhost: it writes users and sessions.
 * Checks: sign-in by session cookie; admin-only pages (readiness, Options Agent) for an admin and a 404 for
 * everyone else; the readiness dashboard's measured rows (quant engine, analytics inventory, AI acceptance,
 * owner actions) with no static green; the analytics pages (indicators chart, MarketScan, Equity AI, F&O)
 * render without script errors; feature-gated APIs refuse rather than answer; one user's data is invisible
 * to another; expired and unknown sessions are sent to /login.
 * Workflows that need an external service (market data, the hosted quant engine, a paid AI provider, a broker)
 * are not exercised here: they are listed in docs/project/PRODUCTION_READINESS.md §5.7 as BLOCKED.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import postgres from "postgres";
import { SCHEMA_SQL } from "../lib/schema.ts";
import { MIGRATIONS, MIGRATIONS_TABLE_SQL } from "../lib/migrations/index.ts";
import { MODULES_DELIVERED } from "../lib/xchart-suite/products.ts";

const require = createRequire(import.meta.url);
const ENGINE = (process.env.XCHART_BROWSER ?? "chromium") as "chromium" | "firefox" | "webkit";
const BASE = process.env.APP_BASE_URL?.replace(/\/+$/, "") ?? "";
const DB_URL = process.env.APP_DATABASE_URL ?? "";
const ADMIN_EMAIL = (process.env.APP_ADMIN_EMAIL ?? "").trim().toLowerCase();
const REQUIRED = process.env.APP_REQUIRE_BROWSER === "1";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
let pw: Any = null;
try {
  pw = require("playwright");
} catch {
  /* reported below */
}

type Ctx = { browser: Any; sql: postgres.Sql; admin: string; alice: string; bob: string; expired: string; aliceId: number; bobId: number };

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const run = randomBytes(4).toString("hex");

async function user(sql: postgres.Sql, email: string, sessionAgeDays = -7): Promise<{ id: number; token: string }> {
  const [u] = await sql<{ id: string }[]>`
    INSERT INTO users (name, email, password_hash, plan, email_verified_at)
    VALUES (${email.split("@")[0]}, ${email}, 'synthetic-test-user:no-password', 'trial', now())
    ON CONFLICT (email) DO UPDATE SET updated_at = now() RETURNING id`;
  const token = randomBytes(32).toString("base64url");
  // sessionAgeDays < 0: expires in the future; > 0: already expired.
  await sql`INSERT INTO sessions (token_hash, user_id, expires_at, user_agent)
            VALUES (${sha256(token)}, ${u.id}, now() - make_interval(days => ${sessionAgeDays}), 'browser-test')`;
  return { id: Number(u.id), token };
}

let ctx: Ctx | null = null;
let why = "";

test.before(async () => {
  if (!BASE) why = "APP_BASE_URL is not set (start the app with `next start` first)";
  else if (!DB_URL) why = "APP_DATABASE_URL is not set (the app's local scratch database)";
  else if (!ADMIN_EMAIL) why = "APP_ADMIN_EMAIL is not set (an address in the app's ADMIN_EMAILS)";
  else if (!/@(localhost|127\.0\.0\.1)[:/]/.test(DB_URL)) why = "APP_DATABASE_URL must be a local scratch database";
  else if (!pw) why = "playwright is not installed";
  if (why) return;
  const sql = postgres(DB_URL, { max: 2, prepare: false, onnotice: () => {} });
  // Same bootstrap as an operator's first deploy: idempotent schema and every migration.
  await sql.unsafe(SCHEMA_SQL);
  await sql.unsafe(MIGRATIONS_TABLE_SQL);
  for (const m of MIGRATIONS) await sql.unsafe(m.sql);
  let browser: Any;
  try {
    browser = await pw[ENGINE].launch();
  } catch (e) {
    why = `${ENGINE} could not start: ${(e as Error).message.split("\n")[0]}`;
    await sql.end();
    return;
  }
  const admin = await user(sql, ADMIN_EMAIL);
  const alice = await user(sql, `alice-${run}@example.test`);
  const bob = await user(sql, `bob-${run}@example.test`);
  const expired = await user(sql, `carol-${run}@example.test`, 1);
  ctx = { browser, sql, admin: admin.token, alice: alice.token, bob: bob.token, expired: expired.token, aliceId: alice.id, bobId: bob.id };
});

test.after(async () => {
  if (!ctx) return;
  await ctx.sql`DELETE FROM users WHERE email LIKE ${"%-" + run + "@example.test"}`;
  await ctx.sql`DELETE FROM sessions WHERE user_agent = 'browser-test' AND user_id IN (SELECT id FROM users WHERE email = ${ADMIN_EMAIL})`;
  await ctx.sql.end();
  await ctx.browser.close();
});

function need(t: { skip: (m: string) => void }): Ctx | null {
  if (ctx) return ctx;
  if (REQUIRED) throw new Error(`Mandatory signed-in browser tests cannot run: ${why}`);
  t.skip(why);
  return null;
}

/** A browser context signed in with `token` (or signed out when null). */
async function as(c: Ctx, token: string | null, viewport?: { width: number; height: number }) {
  const context = await c.browser.newContext(viewport ? { viewport } : {});
  if (token) await context.addCookies([{ name: "txp_session", value: token, url: BASE, httpOnly: true, sameSite: "Lax" }]);
  return context;
}

/** Visits a path, collecting uncaught script errors, failed scripts and console errors. */
async function visit(context: Any, path: string) {
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(`pageerror: ${e.message}`));
  page.on("requestfailed", (r: Any) => {
    const w = r.failure()?.errorText ?? "?";
    if (/ABORTED|cancel/i.test(w) || /[?&]_rsc=/.test(r.url())) return;
    if (["script", "stylesheet"].includes(r.resourceType())) errors.push(`requestfailed: ${r.url()} (${w})`);
  });
  page.on("console", (m: Any) => {
    // API calls that answer 4xx/5xx (no market data here) are checked by the tests themselves.
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`);
  });
  const res = await page.goto(BASE + path, { waitUntil: "load" });
  return { page, res, errors };
}

test(`[${ENGINE}] admin signs in and sees the measured readiness dashboard`, async (t) => {
  const c = need(t);
  if (!c) return;
  const context = await as(c, c.admin);
  try {
    const { page, res, errors } = await visit(context, "/admin/readiness");
    assert.equal(res.status(), 200);
    // The checks run live (each external probe has its own timeout) while loading.tsx is shown.
    await page.getByText(/Outstanding owner actions/).first().waitFor({ timeout: 60_000 });
    const body = await page.locator("body").innerText();
    assert.match(body, /Production readiness/);
    assert.match(body, /Checked live at/);
    // Measured rows: the quant engine (not configured here), analytics inventory, AI acceptance and owner actions.
    for (const name of [/Python quant engine/i, /Analytics inventory/i, /AI production acceptance/i, /Outstanding owner actions/i, /Rate limiting/i]) assert.match(body, name);
    // No static green: with no engine, no AI usage and no market data, outstanding actions keep this blocked.
    assert.match(body, /Outstanding owner actions[\s\S]{0,400}Blocked/i);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test(`[${ENGINE}] admin-only pages: the admin sees them, a signed-in non-admin gets a 404`, async (t) => {
  const c = need(t);
  if (!c) return;
  const admin = await as(c, c.admin);
  const alice = await as(c, c.alice);
  try {
    const a = await visit(admin, "/agent");
    assert.equal(a.res.status(), 200);
    // The agents need the owner-only switch or ACTIONABLE_RECOMMENDATIONS, both off by default: the page says so instead of running.
    assert.match(await a.page.locator("body").innerText(), /neither the owner-only switch \(TXP_OWNER_PRIVATE_RESEARCH\) nor the ACTIONABLE_RECOMMENDATIONS flag is on/);
    for (const path of ["/agent", "/agent/contract", "/admin", "/admin/readiness", "/admin/database", "/agent/xintelligence/discovery", "/admin/waitlist", "/admin/chart-reference", "/admin/data-capabilities", "/agent/archive", "/agent/xintelligence", "/agent/xintelligence/market", "/agent/xintelligence/technical", "/agent/xintelligence/fundamentals", "/agent/xintelligence/equity", "/agent/xintelligence/futures", "/agent/xintelligence/options", "/agent/xintelligence/commodity", "/agent/xintelligence/forex", "/agent/xintelligence/crypto", "/agent/xintelligence/cross-asset", "/agent/xintelligence/strategy", "/agent/xintelligence/xrisk", "/agent/xintelligence/monitor", "/agent/xintelligence/centre", "/agent/xintelligence/chat", "/agent/xintelligence/journal", "/agent/xalgo", "/admin/compliance", "/admin/monitor"]) {
      const v = await visit(alice, path);
      // The terminal's loading.tsx starts streaming before the page calls notFound(), so Next.js sends the
      // not-found page with status 200 (and a noindex robots tag). What matters is what the user receives:
      // the 404 page, with neither the page's content nor its title.
      assert.ok([200, 404].includes(v.res.status()), `${path}: ${v.res.status()}`);
      await v.page.getByText(/could not be found/i).first().waitFor({ timeout: 10_000 });
      const text = await v.page.locator("body").innerText();
      assert.doesNotMatch(text, /Production readiness|Options Agent|ACTIONABLE_RECOMMENDATIONS|waitlist|contract analysis|Chart reference|ADMIN_EMAILS/i, path);
      assert.doesNotMatch(await v.page.title(), /readiness|agent|waitlist|contract|admin|reference/i, `${path} leaks its title`);
      assert.match(await v.page.content(), /<meta name="robots" content="noindex"/, `${path} is indexable`);
      await v.page.close();
    }
    // Admin APIs answer 404 too (no hint that they exist).
    const api = await alice.request.get(BASE + "/api/agent/settings", { failOnStatusCode: false });
    assert.equal(api.status(), 404, "the agent API should be invisible to a non-admin");
  } finally {
    await admin.close();
    await alice.close();
  }
});

test(`[${ENGINE}] analytics pages render for a signed-in user without script errors`, async (t) => {
  const c = need(t);
  if (!c) return;
  const context = await as(c, c.alice);
  try {
    for (const [path, text] of [
      ["/dashboard", /Welcome/],
      ["/charts", /chart|indicator/i],
      ["/ai-intelligence/market-scan", /MarketScan AI/],
      ["/ai-intelligence/equity", /Equity AI/],
      ["/derivatives", /F&O Contracts/],
      ["/watchlists", /watchlist/i],
    ] as const) {
      const { page, res, errors } = await visit(context, path);
      assert.equal(res.status(), 200, path);
      assert.equal(new URL(page.url()).pathname, path, `${path} redirected to ${page.url()}`);
      await page.locator("h1, h2, p, summary").filter({ hasText: text }).first().waitFor({ timeout: 30_000 }).catch(() => {});
      assert.match(await page.locator("body").innerText(), text, path);
      assert.deepEqual(errors, [], path);
      await page.close();
    }
  } finally {
    await context.close();
  }
});

test(`[${ENGINE}] mobile and desktop: owner and admin pages render without script errors or horizontal overflow`, async (t) => {
  const c = need(t);
  if (!c) return;
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const context = await as(c, c.admin, viewport);
    try {
      for (const [path, text] of [
        ["/admin/compliance", /Regulatory and compliance control panel/],
        ["/admin/monitor", /Administrator monitor/],
        ["/admin/database", /Database and migrations/],
        ["/agent/xintelligence/discovery", /Autonomous discovery|ACTIONABLE_RECOMMENDATIONS/],
        ["/agent/xalgo", /XAlgo control centre|ACTIONABLE_RECOMMENDATIONS/],
        ["/agent/xintelligence/journal", /performance and research journal|ACTIONABLE_RECOMMENDATIONS/i],
        ["/agent/xintelligence/chat", /XIntelligence Chat|ACTIONABLE_RECOMMENDATIONS/],
        ["/agent/xintelligence", /XIntelligence|ACTIONABLE_RECOMMENDATIONS/],
        ["/agent/xintelligence/centre", /OPPORTUNITY CENTRE|ACTIONABLE_RECOMMENDATIONS/],
        ["/dashboard", /Welcome/],
      ] as const) {
        const { page, res, errors } = await visit(context, path);
        assert.equal(res.status(), 200, `${path} @${viewport.width}`);
        // Streaming pages (the monitor runs the readiness checks) finish after the first paint.
        await page.locator("h1, p").filter({ hasText: text }).first().waitFor({ timeout: 30_000 });
        await page.waitForLoadState("networkidle").catch(() => {});
        assert.match(await page.locator("body").innerText(), text, `${path} @${viewport.width}`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(overflow <= 2, `${path} overflows horizontally by ${overflow}px at ${viewport.width}px`);
        assert.deepEqual(errors, [], `${path} @${viewport.width}`);
        await page.close();
      }
    } finally {
      await context.close();
    }
  }
});

test(`[${ENGINE}] XChart Suite: landing page, the eleven product pages and the navigation group, on mobile and desktop`, async (t) => {
  const c = need(t);
  if (!c) return;
  const products = ["xpredictor", "xwave", "xtrend", "xforecast", "xscript", "xstrategy", "xquant", "xmatrix", "xcycle", "xflow", "xrotation"];
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const context = await as(c, c.alice, viewport);
    try {
      const pages: [string, RegExp][] = [["/charts/suite?symbol=NSE%3ARELIANCE&tf=1D", /Eleven analytical workspaces/], ...products.map((id): [string, RegExp] => [`/charts/${id}?symbol=NSE%3ARELIANCE&tf=1D`, /What this workspace covers/])];
      for (const [path, text] of pages) {
        const { page, res, errors } = await visit(context, path);
        assert.equal(res.status(), 200, `${path} @${viewport.width}`);
        await page.locator("h1, h2, p, summary").filter({ hasText: text }).first().waitFor({ timeout: 30_000 });
        const body = await page.locator("body").innerText();
        assert.match(body, text, `${path} @${viewport.width}`);
        // Honest status: only products whose module engine shipped (XA.06) say "Available"; none is "Operational"
        // (that needs production verification).
        assert.doesNotMatch(body, /\bOperational\b/, `${path} @${viewport.width}`);
        const pid = path.split("/")[2].split("?")[0];
        for (const badge of await page.locator('[data-testid^="readiness-"]').all()) {
          const id = (await badge.getAttribute("data-testid"))!.slice("readiness-".length);
          assert.equal(/\bAvailable\b/.test(await badge.innerText()), MODULES_DELIVERED.includes(id), `${path}: ${id} says Available only once its module shipped`);
        }
        if (!path.startsWith("/charts/suite") && !MODULES_DELIVERED.includes(pid)) assert.doesNotMatch(body, /\bAvailable\b/, `${path} @${viewport.width}`);
        if (path.startsWith("/charts/suite")) {
          for (const name of ["XPredictor", "XWave", "XTrend", "XForecast", "XScript", "XStrategy", "XQuant", "XMatrix", "XCycle", "XFlow", "XRotation"]) assert.match(body, new RegExp(name));
          // Context travels to the product links.
          assert.ok(await page.locator('a[href="/charts/xwave?symbol=NSE%3ARELIANCE&tf=1D"]').count() > 0, "context kept on product links");
          if (viewport.width >= 1024) {
            const nav = page.getByRole("navigation", { name: "Terminal" }).first();
            assert.ok(await nav.getByRole("link", { name: "XChart PRO" }).count() > 0, "XChart PRO in the nav group");
            assert.ok(await nav.getByRole("link", { name: "XRotation" }).count() > 0, "products in the nav group");
          }
        }
        if (!path.startsWith("/charts/suite")) {
          // A working workspace: with price history, the XChart renderer draws the bars, the source and last bar
          // are named and results are calculated; without it (an empty CI database) it says so and calculates nothing.
          const source = page.locator('[data-testid="ws-source"]').filter({ hasText: /last completed bar|No data for this instrument/ });
          await source.waitFor({ timeout: 30_000 });
          const id = path.split("/")[2].split("?")[0];
          if (/last completed bar/.test(await source.innerText())) {
            assert.ok(await page.locator("canvas").count() > 0, `${path}: chart canvas`);
            // An idle workspace does not keep scheduling redraws (a render loop here froze the chart and the page).
            const frames = await page.evaluate(async () => {
              const raf = window.requestAnimationFrame;
              let n = 0;
              window.requestAnimationFrame = (f) => { n++; return raf(f); };
              await new Promise((r) => setTimeout(r, 500));
              window.requestAnimationFrame = raf;
              return n;
            });
            assert.ok(frames < 60, `${path}: ${frames} redraw requests in 500 ms while idle`);
            if (["xstrategy"].includes(id)) await page.getByText(/Historical simulation on completed bars/).first().waitFor();
            else if (["xmatrix", "xrotation"].includes(id)) await page.getByText(/Common bars:/).first().waitFor({ timeout: 30_000 });
            else if (id !== "xscript") await page.locator('[data-testid^="ws-analysis-"]').first().waitFor({ timeout: 30_000 });
            // XA.06 module engines: a headline, the validation state, and the method, data and limitations.
            if (["xpredictor", "xwave", "xtrend"].includes(id)) {
              const mod = page.getByTestId("ws-module");
              await mod.getByTestId("ws-module-headline").waitFor({ timeout: 30_000 });
              assert.match(await mod.innerText(), /Evaluated on this instrument's history|Descriptive: no forward claim|Not enough history to evaluate/);
              await mod.getByText("ⓘ Method, data and limitations").click();
              assert.match(await mod.innerText(), /Last completed bar[\s\S]*Source[\s\S]*Version[\s\S]*Parameters:/);
              assert.match(await mod.innerText(), /Historical analysis, not advice/);
            }
          } else {
            assert.equal(await page.getByTestId("ws-module-headline").count(), 0, `${path}: no module result without data`);
            assert.equal(await page.locator('[data-testid^="ws-analysis-"]').count(), 0, `${path}: no results without data`);
            assert.doesNotMatch(await page.locator("body").innerText(), /Win rate\s+\d|Return over common bars/, `${path}: no numbers without data`);
          }
          // Context travels to the other workspaces.
          assert.ok(await page.locator('a[href="/charts/xtrend?symbol=NSE%3ARELIANCE&tf=1D"], a[href="/charts/xwave?symbol=NSE%3ARELIANCE&tf=1D"]').count() > 0, `${path}: context links`);
        }
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(overflow <= 2, `${path} overflows horizontally by ${overflow}px at ${viewport.width}px`);
        assert.deepEqual(errors, [], `${path} @${viewport.width}`);
        await page.close();
      }
      // Unknown product: the not-found page (status 200 or 404, see the admin-only test for why), never a workspace.
      const nf = await visit(context, "/charts/not-a-product");
      assert.ok([200, 404].includes(nf.res.status()), `unknown product: ${nf.res.status()}`);
      await nf.page.getByText(/could not be found/i).first().waitFor({ timeout: 10_000 });
      assert.doesNotMatch(await nf.page.locator("body").innerText(), /What this workspace covers/);
      assert.match(await nf.page.content(), /<meta name="robots" content="noindex"/);
      await nf.page.close();
    } finally {
      await context.close();
    }
  }
});

test(`[${ENGINE}] chart pane borders resize the lower panes, in XChart PRO and in a Suite workspace`, async (t) => {
  const c = need(t);
  if (!c) return;
  const context = await as(c, c.alice, { width: 1440, height: 900 });
  try {
    for (const path of ["/charts/xpredictor?symbol=NSE%3ARELIANCE&tf=1D", "/charts?symbol=NSE%3ARELIANCE&tf=1D"]) {
      const { page, errors } = await visit(context, path);
      if (path.includes("xpredictor")) {
        const source = page.locator('[data-testid="ws-source"]').filter({ hasText: /last completed bar|No data for this instrument/ });
        await source.waitFor({ timeout: 30_000 });
        if (!/last completed bar/.test(await source.innerText())) { await page.close(); continue; } // no price history (CI): no panes to resize
      }
      const canvas = page.locator("canvas").first();
      try { await canvas.waitFor({ timeout: 30_000 }); } catch { await page.close(); continue; }
      await page.waitForTimeout(1500);
      const box = (await canvas.boundingBox())!;
      const x = box.x + box.width * 0.4;
      // The border sits where the cursor turns into a row-resize arrow.
      const borders = async () => {
        const ys: number[] = [];
        for (let y = Math.round(box.y + 30); y < box.y + box.height - 30; y += 2) {
          await page.mouse.move(x, y);
          if ((await canvas.evaluate((e: Element) => getComputedStyle(e).cursor)) === "row-resize") ys.push(y);
        }
        return ys.filter((y, i) => i === 0 || y - ys[i - 1] > 4);
      };
      const before = await borders();
      if (!before.length) { await page.close(); continue; } // no lower pane on this instrument
      const y0 = before[before.length - 1] + 2;
      await page.mouse.move(x, y0);
      await page.mouse.down();
      for (let k = 1; k <= 8; k++) await page.mouse.move(x, y0 - k * 10);
      await page.mouse.up();
      await page.waitForTimeout(400);
      const after = await borders();
      assert.ok(after[after.length - 1] < before[before.length - 1] - 50, `${path}: border moved from ${before.at(-1)} to ${after.at(-1)}`);
      // On the left, where each pane's legend sits, the whole grab band must reach the chart: a legend over the divider
      // used to swallow the press (it selected legend text and the pane never moved).
      const yb = after[after.length - 1] + 2, xl = box.x + 30;
      for (let dy = -6; dy <= 6; dy += 2) {
        const tag = await page.evaluate(([px, py]: number[]) => document.elementFromPoint(px, py)?.tagName, [xl, yb + dy]);
        assert.equal(tag, "CANVAS", `${path}: divider band at ${yb + dy}px is covered by ${tag}`);
      }
      await page.mouse.move(xl, yb + 4);
      await page.mouse.down();
      for (let k = 1; k <= 6; k++) await page.mouse.move(xl, yb + 4 + k * 10);
      await page.mouse.up();
      await page.waitForTimeout(400);
      const left = await borders();
      assert.ok(left[left.length - 1] > after[after.length - 1] + 30, `${path}: dragging from the legend side moved the border from ${after.at(-1)} to ${left.at(-1)}`);
      assert.deepEqual(errors, [], path);
      await page.close();
    }
  } finally {
    await context.close();
  }
});

test(`[${ENGINE}] XChart PRO: Analysis Engines run several engines together and keep the user's own indicators`, async (t) => {
  const c = need(t);
  if (!c) return;
  const context = await as(c, c.alice, { width: 1440, height: 900 });
  try {
    const { page, errors } = await visit(context, "/charts?symbol=NSE%3ARELIANCE&tf=1D");
    await page.getByRole("button", { name: "Analysis Engines" }).first().click();
    const panel = page.getByRole("dialog", { name: "Analysis Engines" });
    await panel.waitFor({ timeout: 30_000 });
    // All eleven engines are offered, each with its controls.
    for (const name of ["XPredictor", "XWave", "XTrend", "XForecast", "XScript", "XStrategy", "XQuant", "XMatrix", "XCycle", "XFlow", "XRotation"]) {
      await panel.getByRole("switch", { name: `${name} on the chart` }).waitFor();
      assert.ok(await panel.getByRole("button", { name: `About ${name}` }).count(), `${name} info`);
      assert.ok(await panel.getByRole("button", { name: `${name} settings` }).count(), `${name} settings`);
      assert.ok(await panel.getByLabel(`${name} colour`).count(), `${name} colour`);
      assert.ok(await panel.getByTestId(`engine-${name.toLowerCase()}`).getByRole("link", { name: /Open workspace/ }).count(), `${name} workspace link`);
    }
    const hasData = await page.locator("canvas").count() > 0;
    for (const name of ["XTrend", "XWave"]) {
      const sw = panel.getByRole("switch", { name: `${name} on the chart` });
      await sw.click();
      assert.equal(await sw.getAttribute("aria-checked"), "true", `${name} on`);
    }
    if (hasData) {
      // Results appear per engine, calculated at the last completed bar; drawings are counted in the header.
      await panel.getByTestId("engine-xtrend").locator("li").first().waitFor({ timeout: 30_000 });
      await panel.getByText(/2 on · lower panes \d\/4 · [1-9]\d* drawings/).waitFor({ timeout: 30_000 });
    }
    // Saved in the browser, and the user's saved layout does not gain engine indicators.
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("txp.xpro.engines.v1") ?? "{}"));
    assert.equal(saved.engines?.xtrend?.on, true);
    const layout = await page.evaluate(() => localStorage.getItem("txp.layout.NSE:RELIANCE") ?? "");
    assert.doesNotMatch(layout, /eng~/, "engine indicators stay out of the saved layout");
    // Settings: the main overlay can be hidden without switching the engine off.
    await panel.getByRole("button", { name: "XTrend settings" }).click();
    await panel.getByTestId("engine-xtrend").getByLabel("Main chart overlay").click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("txp.xpro.engines.v1")!).engines.xtrend.overlay), false);
    await panel.getByRole("button", { name: "All off" }).click();
    assert.equal(await panel.getByRole("switch", { name: "XTrend on the chart" }).getAttribute("aria-checked"), "false");
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await context.close();
  }
});

test(`[${ENGINE}] XChart Suite: plan access is enforced on the server (Essential plan has no strategy lab or XScript)`, async (t) => {
  const c = need(t);
  if (!c) return;
  const ess = await user(c.sql, `essential-${run}@example.test`);
  await c.sql`UPDATE users SET plan = 'essential' WHERE id = ${ess.id}`;
  const context = await as(c, ess.token);
  try {
    for (const id of ["xstrategy", "xscript"]) {
      const { page, errors } = await visit(context, `/charts/${id}`);
      await page.getByTestId("ws-locked").waitFor({ timeout: 30_000 });
      const body = await page.locator("body").innerText();
      assert.match(body, /not included in your plan/);
      assert.doesNotMatch(body, /What this workspace covers|Backtest|XScript Lab/);
      assert.equal(await page.locator("canvas").count(), 0, `${id}: nothing runs`);
      assert.deepEqual(errors, []);
      await page.close();
    }
    // The same engines are locked in XChart PRO's Analysis Engines, with the reason, and cannot be switched on.
    const pro = await visit(context, "/charts?symbol=NSE%3ARELIANCE&tf=1D");
    await pro.page.getByRole("button", { name: "Analysis Engines" }).first().click();
    const xs = pro.page.getByRole("switch", { name: "XStrategy on the chart" });
    await xs.waitFor({ timeout: 30_000 });
    assert.equal(await xs.getAttribute("aria-disabled"), "true");
    await xs.click({ force: true }); // marked disabled; a forced click must still not switch it on
    assert.equal(await xs.getAttribute("aria-checked"), "false", "a locked engine stays off");
    await pro.page.getByText(/XStrategy: .*plan does not include/).first().waitFor();
    assert.equal(await pro.page.getByRole("switch", { name: "XTrend on the chart" }).getAttribute("aria-disabled"), null, "open engines are not locked");
    await pro.page.close();
    // A product with no existing entitlement stays open on every plan.
    const open = await visit(context, "/charts/xtrend");
    await open.page.getByText(/What this workspace covers/).first().waitFor({ timeout: 30_000 });
    await open.page.close();
  } finally {
    await context.close(); // the synthetic user is removed with the run's other users
  }
});

test(`[${ENGINE}] without market data or the engine, analytics APIs say what is missing instead of inventing values`, async (t) => {
  const c = need(t);
  if (!c) return;
  const context = await as(c, c.alice);
  try {
    // Research features are off by default: gated, not answered.
    const w = await context.request.get(BASE + "/api/intelligence/watchlist", { failOnStatusCode: false });
    assert.ok(w.status() >= 400, `watchlist answered ${w.status()} with RESEARCH off`);
    assert.equal((await w.json()).ok, false);
    // Equity analysis: no candles in the scratch database. Either an explicit error, or a result whose
    // provenance and quant evidence name their source and freshness (never silent neutral values).
    const e = await context.request.get(BASE + "/api/intelligence/equity/analyze?symbol=RELIANCE", { failOnStatusCode: false });
    const j = await e.json();
    if (e.status() >= 400 || j.ok === false) {
      assert.equal(typeof j.error, "string");
      assert.ok(j.error.length > 0);
    } else {
      assert.ok(j.provenance, "a result without provenance");
      if (j.quant) assert.ok(["engine", "unavailable", "local"].some((k) => JSON.stringify(j.quant).includes(k)));
    }
  } finally {
    await context.close();
  }
});

test(`[${ENGINE}] user isolation: one user's watchlists are invisible to another`, async (t) => {
  const c = need(t);
  if (!c) return;
  const alice = await as(c, c.alice);
  const bob = await as(c, c.bob);
  try {
    const name = `alice-private-${run}`;
    const made = await alice.request.post(BASE + "/api/watchlists", { data: { name }, failOnStatusCode: false });
    assert.ok(made.ok(), `creating a watchlist failed: ${made.status()} ${await made.text()}`);
    const mine = await (await alice.request.get(BASE + "/api/watchlists")).json();
    assert.ok(mine.watchlists.some((l: { name: string }) => l.name === name));
    const theirs = await (await bob.request.get(BASE + "/api/watchlists")).json();
    assert.ok(!theirs.watchlists.some((l: { name: string }) => l.name === name), "bob can see alice's watchlist");
    const id = mine.watchlists.find((l: { name: string }) => l.name === name).id;
    const del = await bob.request.delete(`${BASE}/api/watchlists/${id}`, { failOnStatusCode: false });
    assert.ok(del.status() >= 400, `bob deleted alice's watchlist (${del.status()})`);
    const [row] = await c.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM watchlists WHERE id = ${id} AND user_id = ${c.aliceId}`;
    assert.equal(row.n, 1);
    // The page shows each user only their own email.
    const page = (await visit(bob, "/dashboard")).page;
    assert.doesNotMatch(await page.locator("body").innerText(), new RegExp(`alice-${run}`));
  } finally {
    await alice.close();
    await bob.close();
  }
});

test(`[${ENGINE}] expired, unknown and tampered sessions are sent to /login`, async (t) => {
  const c = need(t);
  if (!c) return;
  for (const token of [c.expired, randomBytes(32).toString("base64url"), c.alice.slice(0, -2) + "xx"]) {
    const context = await as(c, token);
    try {
      const { page } = await visit(context, "/dashboard");
      assert.equal(new URL(page.url()).pathname, "/login");
      const api = await context.request.get(BASE + "/api/watchlists", { failOnStatusCode: false });
      assert.equal(api.status(), 401);
    } finally {
      await context.close();
    }
  }
});

test(`[${ENGINE}] XChart Suite: index → stock picker, whole-index scan and a collapsible coverage section`, async (t) => {
  const c = need(t);
  if (!c) return;
  const context = await as(c, c.alice, { width: 1440, height: 900 });
  try {
    const { page, errors } = await visit(context, "/charts/xtrend?symbol=NSEIDX%3ANIFTY%2050&tf=1D");
    const stocks = page.getByTestId("ws-stock-select");
    await stocks.waitFor({ timeout: 30_000 });
    await page.waitForFunction(() => ((document.querySelector('[data-testid="ws-stock-select"]') as HTMLSelectElement | null)?.options.length ?? 0) > 40, null, { timeout: 30_000 });
    // Coverage is a dropdown: closed at first, opens on click.
    const cover = page.getByTestId("ws-elements");
    assert.equal(await cover.evaluate((e: Element) => (e as HTMLDetailsElement).open), false);
    await cover.locator("summary").click();
    assert.equal(await cover.evaluate((e: Element) => (e as HTMLDetailsElement).open), true);
    // Picking a stock charts it.
    await stocks.selectOption("RELIANCE");
    await page.waitForURL(/symbol=NSE%3ARELIANCE/, { timeout: 30_000 });
    // The whole-index scan finishes with one row per stock, each with the engine's result or the reason for none.
    await page.getByTestId("ws-scan-run").click();
    await page.waitForFunction(() => {
      const s = document.querySelector('[data-testid="ws-scan"] [role="status"]')?.textContent ?? "";
      const m = /(\d+)\/(\d+) done/.exec(s);
      return !!m && m[1] === m[2] && !s.includes("…");
    }, null, { timeout: 240_000 });
    const rows = page.getByTestId("ws-scan-row");
    assert.ok((await rows.count()) >= 40, "one row per NIFTY 50 stock");
    assert.ok((await rows.first().innerText()).trim().length > 0);
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await context.close();
  }
});
