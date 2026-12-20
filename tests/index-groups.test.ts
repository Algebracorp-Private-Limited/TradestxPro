import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BROAD_INDICES, SECTORAL_INDICES, indexLabel } from "../lib/index-groups.ts";

test("every index in the pickers has a constituent list", () => {
  const src = readFileSync(new URL("../lib/constituent-files.ts", import.meta.url), "utf8");
  for (const k of [...BROAD_INDICES, ...SECTORAL_INDICES]) if (k !== "SENSEX") assert.ok(src.includes(`"${k}":`), `${k} missing from CONSTITUENT_FILES`);
  assert.equal(new Set([...BROAD_INDICES, ...SECTORAL_INDICES]).size, BROAD_INDICES.length + SECTORAL_INDICES.length);
  assert.equal(indexLabel("NIFTY HEALTHCARE INDEX"), "Nifty Healthcare");
  assert.equal(indexLabel("NIFTY IT"), "Nifty IT");
});
