#!/usr/bin/env node
// Copies TradestxPro's daily data-only backups to a folder on this computer (Windows, macOS or Linux; Node 18+,
// no packages needed). Run it daily (Task Scheduler / cron) or whenever you like: it downloads only what is new.
//
//   set TXP_BACKUP_TOKEN=<the BACKUP_TOKEN value from Vercel>          (Windows: set, macOS/Linux: export)
//   node scripts/backup-pull.mjs --dir "D:\TradestxPro-backup"
//   node scripts/backup-pull.mjs --dir ~/TradestxPro-backup --url https://www.tradestxpro.com --verify
//
// Files: <dir>/<year>/<kind>/tradestxpro-<kind>-<date>.ndjson.gz, plus <dir>/index.json. Every file is checked
// against the server's SHA-256 before it is kept. When the server rebuilt a day (newer version), the older local
// copy is kept beside it as ...-v<old>.ndjson.gz, so nothing already downloaded is ever lost.
// This copy never confirms files to the server, so it never causes the server copy to be cleared: only the off-site
// copy (scripts/backup-pull.sh on the MilesWeb server) does. Files the server already cleared are skipped.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : d; };
const dir = opt("--dir");
const base = (opt("--url", "https://www.tradestxpro.com")).replace(/\/+$/, "");
const kinds = opt("--kind", "market,research").split(",");
const verify = args.includes("--verify");
const token = process.env.TXP_BACKUP_TOKEN || process.env.BACKUP_TOKEN;
if (!dir || !token) {
  console.error("Usage: TXP_BACKUP_TOKEN=<token> node scripts/backup-pull.mjs --dir <folder> [--url https://www.tradestxpro.com] [--kind market,research] [--verify]");
  process.exit(2);
}
const root = path.resolve(dir.replace(/^~(?=$|[\\/])/, process.env.HOME || process.env.USERPROFILE || "~"));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const headers = { authorization: `Bearer ${token}` };
const indexFile = path.join(root, "index.json");
const index = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")) : { files: {} };

async function get(url, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
      if (r.status === 404) throw Object.assign(new Error("not found (check the URL and TXP_BACKUP_TOKEN)"), { fatal: true });
      if (r.status === 410) throw Object.assign(new Error("no longer on the server (the off-site copy holds it)"), { fatal: true, gone: true });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r;
    } catch (e) {
      if (e.fatal || i >= tries) throw e;
      await new Promise((s) => setTimeout(s, i * 3000));
    }
  }
}

mkdirSync(root, { recursive: true });
const list = (await (await get(`${base}/api/backup/daily`)).json()).backups ?? [];
let fetched = 0, kept = 0, bad = 0;
for (const b of list) {
  if (!kinds.includes(b.kind)) continue;
  const rel = path.join(b.d.slice(0, 4), b.kind, `tradestxpro-${b.kind}-${b.d}.ndjson.gz`);
  const file = path.join(root, rel);
  const known = index.files[rel];
  if (existsSync(file) && known?.sha256 === b.sha256) {
    if (verify && sha(readFileSync(file)) !== b.sha256) { console.error(`CHANGED ON DISK: ${rel}`); bad++; }
    kept++;
    continue;
  }
  if (b.on_server === false) { console.log(`not on the server any more (kept off-site): ${rel}`); continue; }
  const res = await get(`${base}/api/backup/daily?d=${b.d}&kind=${b.kind}`).catch((e) => { if (e.gone) return null; throw e; });
  if (!res) { console.log(`not on the server any more (kept off-site): ${rel}`); continue; }
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha(buf) !== b.sha256 || res.headers.get("x-backup-sha256") !== b.sha256) { console.error(`CHECKSUM MISMATCH, not saved: ${rel}`); bad++; continue; }
  mkdirSync(path.dirname(file), { recursive: true });
  if (existsSync(file) && known) renameSync(file, file.replace(/\.ndjson\.gz$/, `-v${known.version}.ndjson.gz`));
  writeFileSync(file + ".part", buf);
  renameSync(file + ".part", file);
  index.files[rel] = { d: b.d, kind: b.kind, version: b.version, sha256: b.sha256, bytes: b.bytes, rows: b.rows, tables: b.tables, savedAt: new Date().toISOString() };
  writeFileSync(indexFile, JSON.stringify(index, null, 1));
  fetched++;
  console.log(`saved ${rel} (${(buf.length / 1e6).toFixed(2)} MB, ${b.rows} rows)`);
}
index.lastRun = new Date().toISOString();
writeFileSync(indexFile, JSON.stringify(index, null, 1));
console.log(`${fetched} downloaded, ${kept} already up to date${bad ? `, ${bad} problem(s)` : ""}. Folder: ${root}`);
process.exit(bad ? 1 : 0);
