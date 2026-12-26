// Restores TradestxPro daily data backups (files saved by scripts/backup-pull.mjs or the off-site
// scripts/backup-pull.sh) into a PostgreSQL database.
// Existing rows are never overwritten (rows already present are skipped), so it is safe to run over live data.
// Files are restored oldest first (market before research for the same day).
//
//   node --experimental-strip-types scripts/backup-restore.ts --database-url <postgres-url> <file-or-folder> [...]
//   add --dry-run to only verify the files (checksums from index.json when present, row counts from each manifest).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { readBackup, restoreBackup } from "../lib/backup/daily.ts";

const args = process.argv.slice(2);
const at = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const url = at("--database-url");
const dry = args.includes("--dry-run");
const inputs = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--database-url");
if ((!url && !dry) || !inputs.length) {
  console.error("Usage: scripts/backup-restore.ts --database-url <url> [--dry-run] <file-or-folder> [...]");
  process.exit(2);
}
const files: string[] = [];
const walk = (p: string) => { if (statSync(p).isDirectory()) for (const f of readdirSync(p)) walk(path.join(p, f)); else if (/tradestxpro-(market|research)-\d{4}-\d{2}-\d{2}\.ndjson\.gz$/.test(p)) files.push(p); };
for (const i of inputs) walk(path.resolve(i));
const key = (f: string) => { const m = /tradestxpro-(market|research)-(\d{4}-\d{2}-\d{2})/.exec(f)!; return `${m[2]}-${m[1] === "market" ? 0 : 1}`; };
files.sort((a, b) => key(a).localeCompare(key(b)));
const shaFor = (f: string): string | undefined => {
  for (let d = path.dirname(f), k = 0; k < 4; d = path.dirname(d), k++) {
    const ix = path.join(d, "index.json");
    if (existsSync(ix)) return JSON.parse(readFileSync(ix, "utf8")).files?.[path.relative(d, f)]?.sha256;
    // Off-site copy (backup-pull.sh): index.tsv, one line per file: d kind version sha256 bytes saved_at.
    const tsv = path.join(d, "index.tsv");
    if (existsSync(tsv)) {
      const m = /tradestxpro-(market|research)-(\d{4}-\d{2}-\d{2})\.ndjson\.gz$/.exec(f);
      const line = m && readFileSync(tsv, "utf8").split("\n").map((l) => l.split("\t")).find((c) => c[0] === m[2] && c[1] === m[1]);
      return line ? line[3] : undefined;
    }
  }
  return undefined;
};
const sql = dry ? null : postgres(url!, { max: 2, onnotice: () => {} });
let failed = 0;
for (const f of files) {
  try {
    const buf = readFileSync(f);
    if (dry) {
      const { manifest } = readBackup(buf, shaFor(f));
      console.log(`ok ${path.basename(f)}: ${Object.entries(manifest.tables).map(([t, n]) => `${t} ${n}`).join(", ") || "no rows"}`);
      continue;
    }
    const r = await restoreBackup(sql!, buf, shaFor(f));
    console.log(`${r.d} ${r.kind}: inserted ${Object.entries(r.inserted).map(([t, n]) => `${t} ${n}`).join(", ") || "nothing new"}${r.skippedTables.length ? `; tables missing in target: ${r.skippedTables.join(", ")}` : ""}`);
  } catch (e) {
    failed++;
    console.error(`FAILED ${path.basename(f)}: ${(e as Error).message}`);
  }
}
await sql?.end();
console.log(`${files.length - failed} of ${files.length} file(s) ${dry ? "verified" : "restored"}.`);
process.exit(failed ? 1 : 0);
