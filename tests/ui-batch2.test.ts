import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mapLimit, parsePicked } from "../lib/intelligence/xi/multi.ts";

test("parsePicked: comma list, indices, de-duplication, cap and rejects", () => {
  assert.deepEqual(parsePicked("reliance, TCS ,IDX:nifty 50,TCS"), [
    { value: "RELIANCE", symbol: "RELIANCE", isIndex: false },
    { value: "TCS", symbol: "TCS", isIndex: false },
    { value: "IDX:NIFTY 50", symbol: "NIFTY 50", isIndex: true },
  ]);
  assert.deepEqual(parsePicked(["A", "B"]).map((p) => p.symbol), ["A", "B"]);
  assert.equal(parsePicked(Array.from({ length: 20 }, (_, i) => `S${i}`).join(","), 10).length, 10);
  assert.deepEqual(parsePicked("<script>,M&M,BAJAJ-AUTO,;drop").map((p) => p.symbol), ["M&M", "BAJAJ-AUTO"]);
  assert.deepEqual(parsePicked(undefined), []);
  assert.deepEqual(parsePicked(""), []);
});

test("mapLimit keeps order, caps concurrency and turns failures into errors", async () => {
  let live = 0, peak = 0;
  const out = await mapLimit([1, 2, 3, 4, 5], 2, async (x) => {
    live++; peak = Math.max(peak, live);
    await new Promise((r) => setTimeout(r, 5 * (6 - x)));
    live--;
    if (x === 3) throw new Error("boom");
    return x * 10;
  });
  assert.equal(peak, 2);
  assert.deepEqual(out, [{ ok: true, v: 10 }, { ok: true, v: 20 }, { ok: false, error: "boom" }, { ok: true, v: 40 }, { ok: true, v: 50 }]);
  assert.deepEqual(await mapLimit([], 3, async () => 1), []);
});

const page = (p: string) => readFileSync(`app/(terminal)/agent/xintelligence/${p}`, "utf8");

test("agent pages use the dropdown picker, not a typed symbol box", () => {
  for (const p of ["page.tsx", "equity/page.tsx", "fundamentals/page.tsx", "technical/page.tsx", "options/page.tsx", "futures/page.tsx", "xrisk/page.tsx", "cross-asset/page.tsx", "strategy/page.tsx"]) {
    const s = page(p);
    assert.match(s, /<InstrumentPicker /, `${p} has the picker`);
    assert.doesNotMatch(s, /<input name="(symbol|focus|basket|series)"/, `${p} has no typed symbol input`);
  }
  // Several instruments at once give a summary with a link to each full research.
  for (const p of ["page.tsx", "equity/page.tsx", "fundamentals/page.tsx", "technical/page.tsx", "options/page.tsx", "futures/page.tsx"]) {
    assert.match(page(p), /parsePicked\(sp\.symbol/, p);
    assert.match(page(p), /<MultiResults /, p);
  }
  // The index itself can be chosen where index research exists.
  for (const p of ["page.tsx", "technical/page.tsx", "strategy/page.tsx"]) assert.match(page(p), /indexSelectable/, p);
  assert.match(page("options/page.tsx"), /<ContractChooser /);
});

test("option contract list is owner-gated and links to the existing contract analysis", () => {
  const r = readFileSync("app/api/agent/option-contracts/route.ts", "utf8");
  assert.match(r, /adminHandler/);
  assert.doesNotMatch(r, /brokers\/(store|vault)|brokerSession|placeOrder/);
  const c = readFileSync("components/agent/contract-chooser.tsx", "utf8");
  assert.match(c, /\/agent\/contract\?/);
  assert.match(c, /\/api\/agent\/option-contracts/);
  // A strike with no listed contract of the chosen type cannot be opened.
  assert.match(c, /listed \?/);
});
