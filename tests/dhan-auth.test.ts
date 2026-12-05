import { test } from "node:test";
import assert from "node:assert/strict";
import { dhanAppHeaders, dhanConsentUrl, dhanConsumeUrl, dhanExpiry, dhanLoginUrl, dhanSessionFrom } from "../lib/brokers/dhan-auth.ts";
import { BROKER_BY_ID } from "../lib/brokers/catalog.ts";

const NOW = new Date("2026-12-05T04:00:00Z");

test("Dhan connects with Client ID, API key and API secret (no access-token field)", () => {
  const d = BROKER_BY_ID.dhan;
  assert.equal(d.mode, "redirect-user-app");
  assert.deepEqual(d.fields.map((f) => f.key), ["clientId", "apiKey", "apiSecret"]);
  assert.equal(d.fields.find((f) => f.key === "apiSecret")?.type, "password");
  assert.ok(d.steps.some((s) => s.includes("/api/brokers/dhan/callback")));
});

test("Dhan auth URLs and headers follow the official SDK", () => {
  assert.equal(dhanConsentUrl("1000000001"), "https://auth.dhan.co/app/generate-consent?client_id=1000000001");
  assert.equal(dhanLoginUrl("abc-123"), "https://auth.dhan.co/login/consentApp-login?consentAppId=abc-123");
  assert.equal(dhanConsumeUrl("t&1"), "https://auth.dhan.co/app/consumeApp-consent?tokenId=t%261");
  const h = dhanAppHeaders("KEY", "SECRET");
  assert.equal(h.app_id, "KEY");
  assert.equal(h.app_secret, "SECRET");
});

test("token expiry: zone-less times are IST, unreadable falls back to 24 hours", () => {
  assert.equal(dhanExpiry("2026-12-06T09:30:00", NOW).toISOString(), "2026-12-06T04:00:00.000Z");
  assert.equal(dhanExpiry("2026-12-06 09:30:00", NOW).toISOString(), "2026-12-06T04:00:00.000Z");
  assert.equal(dhanExpiry("06/12/2026 09:30", NOW).toISOString(), "2026-12-06T04:00:00.000Z");
  assert.equal(dhanExpiry("2026-12-06T04:00:00Z", NOW).toISOString(), "2026-12-06T04:00:00.000Z");
  assert.equal(dhanExpiry(undefined, NOW).toISOString(), "2026-12-06T04:00:00.000Z");
  assert.equal(dhanExpiry("soon", NOW).toISOString(), "2026-12-06T04:00:00.000Z");
});

test("consume-consent response becomes the same session shape the data calls already use", () => {
  const ok = dhanSessionFrom({ dhanClientId: 1000000001, dhanClientName: "A Trader", accessToken: " tok ", expiryTime: "2026-12-06T09:30:00" }, "1000000001", NOW);
  assert.ok(!("error" in ok));
  if (!("error" in ok)) {
    assert.deepEqual(ok.session, { clientId: "1000000001", accessToken: "tok" });
    assert.equal(ok.label, "A Trader (1000000001)");
    assert.equal(ok.expiresAt.toISOString(), "2026-12-06T04:00:00.000Z");
  }
  assert.ok("error" in dhanSessionFrom({ dhanClientId: "999", accessToken: "tok" }, "1000000001", NOW), "different client is refused");
  assert.ok("error" in dhanSessionFrom({ dhanClientId: "1000000001" }, "1000000001", NOW), "no token is refused");
  assert.ok("error" in dhanSessionFrom(null, "1000000001", NOW));
});
