// Writes docs/project/XCHART_DATA_CAPABILITY_ASSESSMENT.md from lib/xchart-pro/data-capability.ts (B.32).
// Run: node --experimental-strip-types --no-warnings scripts/data-capability-md.ts
import { writeFileSync } from "node:fs";
import { renderCapabilityMarkdown } from "../lib/xchart-pro/data-capability.ts";

writeFileSync(new URL("../docs/project/XCHART_DATA_CAPABILITY_ASSESSMENT.md", import.meta.url), renderCapabilityMarkdown() + "\n");
console.log("wrote docs/project/XCHART_DATA_CAPABILITY_ASSESSMENT.md");
