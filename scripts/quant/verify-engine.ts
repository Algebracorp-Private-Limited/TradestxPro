// Runs the end-to-end engine verification (lib/quant/verify.ts) from the command line, e.g. in CI
// against a locally started engine:  QUANT_ENGINE_URL=http://localhost:8765 QUANT_ENGINE_TOKEN=… node --experimental-strip-types scripts/quant/verify-engine.ts
// Exits non-zero if any check fails. Prints statuses and latencies only (never the token).
import { quantConfigFromEnv } from "../../lib/quant/client.ts";
import { verifyEngine } from "../../lib/quant/verify.ts";

const cfg = quantConfigFromEnv();
if (!cfg) {
  console.error("Set QUANT_ENGINE_URL and QUANT_ENGINE_TOKEN (HTTPS, or http://localhost).");
  process.exit(2);
}
const r = await verifyEngine(cfg);
for (const c of r.checks) console.log(`${c.pass ? "PASS" : "FAIL"} ${c.id.padEnd(22)} ${String(c.httpStatus ?? "-").padEnd(4)} ${String(c.ms).padStart(5)} ms  ${c.detail}`);
console.log(`${r.passed} passed, ${r.failed} failed (${r.note})`);
process.exit(r.failed ? 1 : 0);
