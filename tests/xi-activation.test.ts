import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DHAN_RENEW_URL, DHAN_RENEW_WITHIN_HOURS, dhanRenewDue, dhanRenewHeaders, dhanRenewedSession } from "../lib/brokers/dhan-auth.ts";
import { assetRows, aiRows, brokerLive, permissionRows, OWNER_PERMISSION_PLAN, DHAN_RENEWAL_EXPLANATION, type DataFacts } from "../lib/intelligence/xi/activation.ts";
import { flagStates, isEnabled } from "../lib/flags.ts";
import { providerStatus } from "../lib/intelligence/ai-providers/config.ts";

const NOW = new Date("2026-12-28T06:00:00Z");
const src = (p: string) => readFileSync(p, "utf8");

test("Dhan renewal: due only while the token is active and inside the window; a lapsed token is never renewed", () => {
  const h = (x: number) => new Date(NOW.getTime() + x * 3600_000);
  assert.equal(dhanRenewDue(h(22), NOW), "due");
  assert.equal(dhanRenewDue(h(23.5), NOW), "not-due");
  assert.equal(dhanRenewDue(h(2), NOW, 3), "due");
  assert.equal(dhanRenewDue(h(5), NOW, 3), "not-due");
  assert.equal(dhanRenewDue(h(-1), NOW), "lapsed");
  assert.equal(dhanRenewDue(new Date(NOW.getTime() + 30_000), NOW), "lapsed", "under a minute left is treated as lapsed");
  assert.equal(dhanRenewDue(null, NOW), "unknown");
  assert.ok(DHAN_RENEW_WITHIN_HOURS > 11.5 && DHAN_RENEW_WITHIN_HOURS < 24, "the two daily crons (11.5 h apart) each fall inside the window");
});

test("Dhan renewal: the SDK's endpoint and headers; only the token and client ID are sent", () => {
  assert.equal(DHAN_RENEW_URL, "https://api.dhan.co/v2/RenewToken");
  const hd = dhanRenewHeaders({ accessToken: "tok", clientId: "100" });
  assert.deepEqual(Object.keys(hd).sort(), ["Accept", "access-token", "dhanClientId"]);
  assert.doesNotMatch(JSON.stringify(hd), /pin|totp|password|secret/i);
  const ok = dhanRenewedSession({ accessToken: " new ", expiryTime: "2026-12-29T11:30:00", dhanClientId: 100 }, "100", NOW);
  assert.ok(ok.session && ok.expiresAt);
  assert.equal(ok.session.accessToken, "new");
  assert.equal(ok.expiresAt.toISOString(), "2026-12-29T06:00:00.000Z", "zone-less expiry is IST");
  assert.ok("error" in dhanRenewedSession({ accessToken: "x", dhanClientId: "999" }, "100", NOW), "another client's token is refused");
  const bad = dhanRenewedSession({ status: "failure", errorMessage: "Token expired" }, "100", NOW);
  assert.match(bad.error ?? "", /Token expired/);
  assert.ok("session" in dhanRenewedSession({ token: "t2" }, "100", NOW), "accepts the token field Dhan returns");
});

test("renewal on the server: compare-and-set, audited, failure keeps the current token, wired into the crons and monitor", () => {
  const s = src("lib/brokers/store.ts");
  assert.match(s, /export async function renewBrokerSessions/);
  assert.match(s, /AND session_enc = \$\{r\.session_enc\}/, "a login made meanwhile is never overwritten");
  assert.match(s, /if \(due !== "due"\)/, "only due sessions are renewed");
  assert.match(s, /broker\.session\.renewed/);
  assert.doesNotMatch(s.slice(s.indexOf("renewBrokerSessions")), /status = 'expired'/, "a failed renewal does not end the session early");
  const a = src("lib/brokers/adapters.ts");
  assert.match(a, /async renew\(\{ session \}\)/);
  assert.match(a, /dhanRenewHeaders\(/);
  for (const p of ["app/api/cron/instruments/route.ts", "app/api/cron/eod/route.ts"]) {
    const r = src(p);
    assert.match(r, /cronAuth\(req\) === "ok" \? await renewBrokerSessions\(\)/, `${p}: only an authenticated cron renews`);
  }
  assert.match(src("app/api/cron/xi-monitor/route.ts"), /renewBrokerSessions\(new Date\(\), 3\)/);
  assert.doesNotMatch(src("lib/intelligence/xi/monitor-server.ts"), /brokers\/store/, "research code never imports broker credentials");
  assert.equal(DHAN_RENEWAL_EXPLANATION.length >= 4, true);
  assert.ok(DHAN_RENEWAL_EXPLANATION.some((l) => /MFA is never bypassed/.test(l)));
});

const facts = (over: Partial<DataFacts> = {}): DataFacts => ({
  now: NOW.toISOString(), expectedSession: "2026-12-24",
  eod: [{ kind: "equity", last: "2026-12-18", days: 283 }, { kind: "index", last: "2026-12-18", days: 283 }, { kind: "fo", last: "2026-12-18", days: 10 }],
  instruments: [{ exchange: "NSE", count: 4427 }, { exchange: "BSE", count: 6702 }], lastInstrumentSync: "2026-12-19T18:14:50Z",
  derivatives: [{ exchange: "NFO", type: "FUTIDX", contracts: 18, underlyings: 6 }, { exchange: "NFO", type: "FUTSTK", contracts: 651, underlyings: 218 }, { exchange: "NFO", type: "OPTIDX", contracts: 12142, underlyings: 6 }, { exchange: "NFO", type: "OPTSTK", contracts: 75369, underlyings: 218 }],
  constituents: { indices: 6, rows: 1576, updated: null }, indicesTracked: 169, foContracts: { days: 1, last: "2026-12-18" }, foFutures: { days: 1, last: "2026-12-18" },
  fundamentals: { companies: 0, last: null }, intradayIndexBars: 43309, brokers: [], ...over,
});

test("market data: every asset class is reported; nothing without a source is operational", () => {
  const rows = assetRows(facts());
  const ids = rows.map((r) => r.id);
  for (const id of ["dhan", "icici", "nse-equity", "nifty-indices", "futures", "option-chains", "option-premium-history", "historical-oi", "historical-iv", "greeks", "fundamentals", "commodity", "currency", "crypto"]) assert.ok(ids.includes(id), id);
  for (const r of rows) {
    for (const k of ["provider", "entitlement", "connection", "instruments", "history"] as const) assert.ok(r[k], `${r.id}.${k}`);
    if (r.status !== "operational") assert.ok(r.ownerAction || r.missing.length || r.status === "partial", `${r.id} names what is missing or what to do`);
  }
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(by.commodity.status, "unsupported");
  assert.equal(by.currency.status, "unsupported");
  assert.equal(by["nse-equity"].status, "stale", "18 Dec is behind the expected 24 Dec session");
  assert.equal(by.dhan.status, "not-configured");
  assert.equal(by["option-chains"].status, "partial", "EOD chain only without a broker");
  assert.equal(by.greeks.freshness, "theoretical", "model Greeks are labelled theoretical");
  assert.equal(by["historical-iv"].freshness, "theoretical");
  assert.equal(by.fundamentals.status, "not-configured");
  assert.match(by.commodity.ownerAction!, /No purchase is made without your approval/);
});

test("market data: a live Dhan session makes chains, premium history and Greeks live; an expired one does not", () => {
  const exp = new Date(NOW.getTime() + 5 * 3600_000).toISOString();
  const live = Object.fromEntries(assetRows(facts({ brokers: [{ broker: "dhan", status: "connected", expiresAt: exp, lastError: null, connectedAt: NOW.toISOString() }], eod: [{ kind: "equity", last: "2026-12-24", days: 290 }, { kind: "index", last: "2026-12-24", days: 290 }, { kind: "fo", last: "2026-12-24", days: 30 }], foContracts: { days: 30, last: "2026-12-24" }, foFutures: { days: 30, last: "2026-12-24" } })).map((r) => [r.id, r]));
  assert.equal(live.dhan.status, "operational");
  assert.equal(live["option-chains"].status, "operational");
  assert.equal(live["option-premium-history"].freshness, "live");
  assert.equal(live.greeks.status, "operational");
  assert.equal(live["nse-equity"].status, "operational");
  assert.equal(live["historical-oi"].status, "operational");
  const old = new Date(NOW.getTime() - 3600_000).toISOString();
  const dead = { broker: "dhan", status: "connected", expiresAt: old, lastError: null, connectedAt: null };
  assert.equal(brokerLive(dead, NOW.toISOString()), false);
  const r = Object.fromEntries(assetRows(facts({ brokers: [dead] })).map((x) => [x.id, x]));
  assert.equal(r.dhan.status, "stale");
  assert.match(r.dhan.connection, /expired/);
});

test("AI and quant: deterministic research stays available; the LLM never supplies numbers", () => {
  const none = aiRows({ providers: providerStatus({}), aiDisabled: false, quant: { configured: false, mode: "off", tokenSet: false }, shadow: null });
  assert.equal(none.find((r) => r.id === "ai-anthropic")!.status, "not-configured");
  assert.equal(none.find((r) => r.id === "ai-fallback")!.status, "operational");
  assert.equal(none.find((r) => r.id === "ts-fallback")!.status, "operational");
  assert.equal(none.find((r) => r.id === "quant-engine")!.status, "not-configured");
  const on = aiRows({ providers: providerStatus({ ANTHROPIC_API_KEY: "x" }), aiDisabled: false, quant: { configured: true, mode: "shadow", tokenSet: true }, shadow: { observations: 10, mismatches: 1 } });
  const a = on.find((r) => r.id === "ai-anthropic")!;
  assert.equal(a.status, "operational");
  assert.match(a.detail, /prices, Greeks, targets and probabilities always come from the engines/);
  assert.equal(on.find((r) => r.id === "shadow")!.status, "partial");
  assert.doesNotMatch(JSON.stringify(on), /"x"/, "no key value is shown");
});

test("owner permissions: each flag is explained, the shared flag is not recommended, live execution stays hard-disabled", () => {
  const rows = permissionRows(flagStates({ TXP_FLAG_ACTIONABLE_RECOMMENDATIONS: "1", TXP_FLAG_LIVE_EXECUTION: "1" }));
  assert.deepEqual(rows.map((r) => r.flag), ["RESEARCH", "ACTIONABLE_RECOMMENDATIONS", "PERSONALIZED_RECOMMENDATIONS", "CRYPTO_RECOMMENDATIONS", "PAPER_TRADING", "LIVE_EXECUTION"]);
  assert.equal(rows.find((r) => r.flag === "LIVE_EXECUTION")!.enabled, false);
  assert.equal(isEnabled("LIVE_EXECUTION", { TXP_FLAG_LIVE_EXECUTION: "1" }), false);
  assert.match(rows.find((r) => r.flag === "ACTIONABLE_RECOMMENDATIONS")!.recommendation, /Keep off: it would publish actionable levels/);
  assert.ok(OWNER_PERMISSION_PLAN.some((l) => /no other administrator/.test(l)));
  assert.ok(OWNER_PERMISSION_PLAN.some((l) => /LIVE_EXECUTION stays hard-disabled/.test(l)));
  assert.ok(OWNER_PERMISSION_PLAN.some((l) => /do not unlock/.test(l)));
  // The switch is built outside the flag list (server-only environment, not a feature flag users could see).
  assert.doesNotMatch(src("lib/flags.ts"), /OWNER_PRIVATE_RESEARCH/);
  assert.match(src("lib/agent/owner-gate.ts"), /TXP_OWNER_PRIVATE_RESEARCH/);
  assert.ok(OWNER_PERMISSION_PLAN.some((l) => /never changes the public presentation gate/.test(l)));
});

test("activation page: owner only (not every administrator), facts only, no secret values", () => {
  const p = src("app/(terminal)/admin/activation/page.tsx");
  assert.match(p, /o\.id === user\.id/);
  assert.match(p, /notFound\(\)/);
  const s = src("lib/intelligence/xi/activation-server.ts");
  assert.match(s, /^import "server-only";/);
  assert.doesNotMatch(s, /session_enc|credentials_enc/, "never reads broker secrets");
  assert.doesNotMatch(s, /env\.(ANTHROPIC_API_KEY|OPENAI_API_KEY|QUANT_ENGINE_TOKEN)\b(?!\))/, "env values are only tested for presence");
});
