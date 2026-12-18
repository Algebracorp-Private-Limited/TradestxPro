// Writes the generated signal documents (S.01) from lib/xchart-pro/signals.
// Run: node --experimental-strip-types --no-warnings scripts/signal-inventory-md.ts
import { writeFileSync } from "node:fs";
import { renderAddendumStatusMarkdown, renderSignalInventoryMarkdown } from "../lib/xchart-pro/signals/docs.ts";

for (const [file, body] of [
  ["XCHART_INDICATOR_SIGNAL_INVENTORY.md", renderSignalInventoryMarkdown()],
  ["XCHART_SIGNALS_ADDENDUM_STATUS.md", renderAddendumStatusMarkdown()],
] as const) {
  writeFileSync(new URL(`../docs/project/${file}`, import.meta.url), body + "\n");
  console.log(`wrote docs/project/${file}`);
}
