// 4.1A.4.11 broker regression: the Angel One fixes of PRs #35, #37 and #38, and the catalogue of all seven brokers.
// Live verification needs the owner's own accounts: docs/project/BROKER_VERIFICATION.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ANGEL_LOGIN_PATH, angelLoginBody, angelRefusal } from "../lib/brokers/angel-format.ts";
import { BROKERS, BROKER_BY_ID } from "../lib/brokers/catalog.ts";

test("brokers: all seven are catalogued, and secrets typed by the user are never stored", () => {
  assert.deepEqual(BROKERS.map((b) => b.id).sort(), ["angel", "dhan", "fyers", "icici", "kotak", "upstox", "zerodha"]);
  for (const b of BROKERS) for (const f of b.fields) {
    if (/pin|totp|otp|password|mpin/i.test(f.key)) assert.equal(f.store, false, `${b.id}.${f.key} must not be stored`);
  }
});

test("PR #35: Angel One logs in directly with client ID, PIN and TOTP (no publisher redirect)", () => {
  const a = BROKER_BY_ID.angel;
  assert.equal(a.mode, "form");
  assert.deepEqual(a.fields.map((f) => [f.key, f.store]), [["apiKey", true], ["clientCode", true], ["pin", false], ["totp", false]]);
  assert.equal(ANGEL_LOGIN_PATH, "/rest/auth/angelbroking/user/v1/loginByPassword");
  assert.deepEqual(angelLoginBody({ clientCode: " a123456 ", pin: "12 34", totp: "123-456" }), { clientcode: "A123456", password: "1234", totp: "123456" });
  assert.deepEqual(angelLoginBody({ clientCode: "A1", pin: "", totp: "1" }), { missing: "PIN" });
  assert.deepEqual(angelLoginBody({ pin: "1", totp: "1" }), { missing: "Client ID" });
  assert.deepEqual(angelLoginBody({ clientCode: "A1", pin: "1" }), { missing: "TOTP" });
});

test("PR #38: a refused data request keeps a session whose profile still answers", async () => {
  const kept = await angelRefusal("option Greeks", "Angel One rejected the login or session: Access denied because of insufficient permission", async () => true);
  assert.equal(kept.expired, false);
  assert.match(kept.message, /refused option Greeks although your session is valid \(Access denied because of insufficient permission\)/);
  const gone = await angelRefusal("market quotes", "401", async () => false);
  assert.equal(gone.expired, true);
  const probeFails = await angelRefusal("market quotes", "401", async () => { throw new Error("network"); });
  assert.equal(probeFails.expired, true); // an unreachable profile check is not proof that the session works
});

test("PR #37/#38: Angel One is in the quote and chart-history fallback orders", () => {
  const quotes = readFileSync(new URL("../lib/brokers/quotes.ts", import.meta.url), "utf8");
  const adapters = readFileSync(new URL("../lib/brokers/adapters.ts", import.meta.url), "utf8");
  assert.match(quotes, /QUOTE_PREFERENCE: BrokerId\[\] = \["dhan", "angel", "icici"\]/);
  assert.match(adapters, /HISTORY_PREFERENCE: BrokerId\[\] = \[[^\]]*"angel"[^\]]*\]/);
  assert.match(adapters, /angel\b.*\bhistory|historical candles/);
});
