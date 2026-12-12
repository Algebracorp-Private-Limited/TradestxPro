// Writes docs/project/XCHART_STUDY_READINESS.md from lib/xchart-pro/study-readiness.ts (B.51).
// Run: node --experimental-strip-types --no-warnings scripts/study-readiness-md.ts
import { writeFileSync } from "node:fs";
import { renderReadinessMarkdown } from "../lib/xchart-pro/study-readiness.ts";

writeFileSync(new URL("../docs/project/XCHART_STUDY_READINESS.md", import.meta.url), renderReadinessMarkdown() + "\n");
console.log("wrote docs/project/XCHART_STUDY_READINESS.md");
