// Writes docs/project/XCHART_DEEPCHARTS_AUDIT.md from lib/xchart-pro/competitive-audit.ts (B.31).
// Run: node --experimental-strip-types --no-warnings scripts/competitive-audit-md.ts
import { writeFileSync } from "node:fs";
import { renderAuditMarkdown } from "../lib/xchart-pro/competitive-audit.ts";

writeFileSync(new URL("../docs/project/XCHART_DEEPCHARTS_AUDIT.md", import.meta.url), renderAuditMarkdown() + "\n");
console.log("wrote docs/project/XCHART_DEEPCHARTS_AUDIT.md");
