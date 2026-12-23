import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { FIELDS, PROVIDERS, REQUIRED_TABLES, bestAvailable, matrixMarkdown, platformGaps } from "../lib/intelligence/market-data/provider-matrix.ts";

test("every provider has a cell for every field", () => {
  for (const p of PROVIDERS) for (const f of FIELDS) assert.ok(p.cells[f.id], `${p.id}.${f.id}`);
});

test("every integrated cell is backed by code that contains its marker", () => {
  for (const p of PROVIDERS) for (const f of FIELDS) {
    const c = p.cells[f.id];
    if (c.status !== "integrated") { assert.equal(c.class, "unavailable", `${p.id}.${f.id} not integrated but has a data class`); continue; }
    assert.ok(c.files?.length && c.marker, `${p.id}.${f.id} has no evidence`);
    assert.notEqual(c.class, "unavailable", `${p.id}.${f.id}`);
    for (const file of c.files!) {
      assert.ok(existsSync(file), file);
      assert.ok(readFileSync(file, "utf8").includes(c.marker!), `${file} lacks "${c.marker}" (${p.id}.${f.id})`);
    }
  }
});

test("model output is never labelled as broker data", () => {
  for (const p of PROVIDERS) for (const f of FIELDS) {
    const c = p.cells[f.id];
    if (c.marker === 'greeksSource: "model"') assert.equal(c.class, "theoretical", `${p.id}.${f.id}`);
  }
  assert.ok(Object.values(PROVIDERS.find((p) => p.id === "model")!.cells).every((c) => c.class === "theoretical" || c.class === "unavailable"));
});

test("only brokers the platform calls for chains can serve the Options Agent", () => {
  const chain = PROVIDERS.filter((p) => p.kind === "broker" && p.cells["option-chain"].status === "integrated").map((p) => p.id).sort();
  assert.deepEqual(chain, ["angel", "dhan", "icici"]);
  assert.match(readFileSync("lib/options/chain.ts", "utf8"), /CHAIN_PREFERENCE: BrokerId\[\] = \["dhan", "angel", "icici"\]/);
});

test("best available class follows what is connected", () => {
  const none = bestAvailable([]);
  assert.equal(none["daily-candles"].class, "eod");
  assert.equal(none["option-chain"].class, "eod");
  assert.equal(none["intraday-candles"].class, "unavailable");
  assert.equal(none.greeks.class, "theoretical");
  assert.equal(none.crypto.class, "real-time");
  const icici = bestAvailable(["icici"]);
  assert.equal(icici["intraday-candles"].class, "real-time");
  assert.equal(icici.greeks.class, "theoretical"); // Breeze has no broker Greeks
  assert.equal(bestAvailable(["dhan"]).greeks.class, "real-time");
});

test("commodities and currency derivatives are platform gaps, reported not hidden", () => {
  assert.deepEqual(platformGaps().sort(), ["commodities", "forex"]);
});

test("the matrix document is generated from the module", () => {
  assert.equal(readFileSync("docs/project/XI_02_DATA_CAPABILITY_MATRIX.md", "utf8"), matrixMarkdown() + "\n");
});

test("the admin page is admin-only and linked from the admin hub and nav", () => {
  const page = readFileSync("app/(terminal)/admin/data-capabilities/page.tsx", "utf8");
  assert.match(page, /if \(!isAdmin\(user\)\) notFound\(\)/);
  assert.ok(readFileSync("app/(terminal)/admin/page.tsx", "utf8").includes("/admin/data-capabilities"));
  assert.ok(readFileSync("components/terminal-nav.tsx", "utf8").includes("/admin/data-capabilities"));
});

test("provider ids match broker ids so connected brokers are recognised", () => {
  const catalog = readFileSync("lib/brokers/catalog.ts", "utf8");
  for (const p of PROVIDERS.filter((x) => x.kind === "broker")) assert.ok(catalog.includes(`"${p.id}"`), p.id);
});

test("a source that needs an unapplied migration does not count as available on the deployment", () => {
  assert.deepEqual(REQUIRED_TABLES, ["fo_futures"]);
  assert.equal(bestAvailable([], new Set()).futures.class, "unavailable");
  assert.equal(bestAvailable([], new Set(["fo_futures"])).futures.class, "eod");
  assert.equal(bestAvailable(["dhan"], new Set()).futures.class, "real-time");
  const page = readFileSync("app/(terminal)/admin/data-capabilities/page.tsx", "utf8");
  assert.match(page, /bestAvailable\(connected, tables\)/);
  assert.match(page, /to_regclass/);
});
