/**
 * Writes the XChart indicator integration contract (4.1A.4.8) to docs/project/xchart-indicator-contract.json:
 * every registered indicator with its parameters, outputs, pane, scale, warm-up, engine availability, cross-engine
 * validation status and rendering compatibility. `--check` fails when the committed file is out of date.
 *   node --experimental-strip-types scripts/xchart/indicator-contract.ts [--check]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONTRACT_VERSION, indicatorContract } from "../../lib/xchart-sdk/indicators/contract.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const OUT = join(ROOT, "docs/project/xchart-indicator-contract.json");
const catalog = JSON.parse(readFileSync(join(ROOT, "services/quant-engine/app/indicators/catalog.json"), "utf8")) as { indicators: { id: string }[] };
const validation = JSON.parse(readFileSync(join(ROOT, "services/quant-engine/app/indicators/validation.json"), "utf8")) as { indicators: Record<string, { status: string }> };
const python = Object.fromEntries(catalog.indicators.map((c) => [c.id, { status: validation.indicators[c.id]?.status ?? "not-validated" }]));
const entries = indicatorContract(python);
const summary = {
  indicators: entries.length,
  python: entries.filter((e) => e.calculation.python).length,
  validatedMatch: entries.filter((e) => e.validation === "match").length,
  typescriptOnly: entries.filter((e) => e.validation === "typescript-only").map((e) => e.id),
  renderable: entries.filter((e) => e.rendering.supported).length,
  overlay: entries.filter((e) => e.pane === "overlay").length,
  separate: entries.filter((e) => e.pane === "separate").length,
};
const body = JSON.stringify({ contract: CONTRACT_VERSION, generatedBy: "scripts/xchart/indicator-contract.ts", sources: ["lib/xchart-sdk/indicators (registry)", "services/quant-engine/app/indicators/catalog.json", "services/quant-engine/app/indicators/validation.json"], summary, indicators: entries }, null, 1) + "\n";
if (process.argv.includes("--check")) {
  let cur = "";
  try { cur = readFileSync(OUT, "utf8"); } catch { /* missing */ }
  if (cur !== body) {
    console.error("docs/project/xchart-indicator-contract.json is out of date: run scripts/xchart/indicator-contract.ts");
    process.exit(1);
  }
  console.log(`indicator contract up to date (${entries.length} indicators)`);
} else {
  writeFileSync(OUT, body);
  console.log(JSON.stringify(summary));
}
