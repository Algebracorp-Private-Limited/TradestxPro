# Daily data backups (DATA-011, migration 022)

TradestxPro keeps every session's data in the live database (nothing is pruned) and, in addition, makes one
compressed backup file per session. There are two copies of each file:

1. **On the server**, in the `data_backups` table of the same Neon database (migration 022).
2. **On your computer**, downloaded by `scripts/backup-pull.mjs`.

## What is in a backup (and what is not)

| File | Contents |
|---|---|
| `tradestxpro-market-<date>.ndjson.gz` | That session's rows of `eod_days`, `candles`, `equity_day_stats`, `screener_snapshot`, `market_breadth_daily`, `fo_activity`, `fo_option_history`, `fo_future_history` (official NSE end-of-day files as loaded) |
| `tradestxpro-research-<date>.ndjson.gz` | The private research archive for that date: `agent_recommendations`, `agent_recommendation_events`, `agent_research_runs`, `xi_scan_runs`, `xi_scan_items` |

Never included: users, sessions, sign-in codes, broker connections or tokens, API keys, audit logs, watchlists,
notifications, e-mail addresses. A recommendation row refers to its owner only by numeric user id.

Format: gzip-compressed NDJSON. Line 1 is a manifest (`backup`, `format`, `kind`, `d`, `generatedAt`, rows per
table, tables missing on the server); every further line is `{"t": table, "r": row}`, with rows exactly as
PostgreSQL serialises them. Each file has a SHA-256 checksum. A full F&O session is about 1.8 MB; a research file
is a few kB.

## When backups are made

The evening EOD job (`/api/cron/eod`), after loading the session, builds the backups the server does not have yet:
oldest first, at most three sessions per run, so older history fills in over a few runs. A session is rebuilt
(version + 1) when its data is reloaded, and a recent day's research file is rebuilt when new research arrives for
it. Without migration 022 the step does nothing.

## Copying to your computer

1. In Vercel → Project → Settings → Environment Variables, add `BACKUP_TOKEN` with at least 32 random characters
   (for example the output of `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), and
   redeploy. It is separate from `CRON_SECRET`; the endpoint answers 404 without it.
2. On your computer install Node.js 18 or newer and get `scripts/backup-pull.mjs` from the repository (it needs no
   other files or packages).
3. Windows (Command Prompt):

   ```bat
   set TXP_BACKUP_TOKEN=<the same value>
   node backup-pull.mjs --dir "D:\TradestxPro-backup"
   ```

   macOS / Linux:

   ```bash
   TXP_BACKUP_TOKEN=<the same value> node backup-pull.mjs --dir ~/TradestxPro-backup
   ```

Files go to `<dir>/<year>/<kind>/`, with an `index.json` listing each file's version and checksum. Only new or
changed files are downloaded; a file whose checksum does not match is never saved; when the server rebuilt a day,
the older local copy is kept as `...-v<old>.ndjson.gz`. Add `--verify` to re-check every local file.

### Run it every day

- **Windows Task Scheduler:** Create Basic Task → Daily, 21:30 → Start a program: `cmd.exe`, arguments
  `/c set TXP_BACKUP_TOKEN=<value>&& node "C:\path\backup-pull.mjs" --dir "D:\TradestxPro-backup" >> "D:\TradestxPro-backup\pull.log" 2>&1`.
  Tick "Run task as soon as possible after a scheduled start is missed".
- **macOS / Linux cron:** `30 21 * * 1-5 TXP_BACKUP_TOKEN=<value> node /path/backup-pull.mjs --dir ~/TradestxPro-backup >> ~/TradestxPro-backup/pull.log 2>&1`

The owner can also download a single file while signed in: `/api/backup/daily` lists them and
`/api/backup/daily?d=2026-12-18&kind=market` returns one.

## Restoring

```bash
node --experimental-strip-types scripts/backup-restore.ts --dry-run D:\TradestxPro-backup
node --experimental-strip-types scripts/backup-restore.ts --database-url <postgres-url> D:\TradestxPro-backup
```

`--dry-run` checks every file (checksum from `index.json`, row counts from the manifest). A restore applies files
oldest first, market before research, inside one transaction per file. Rows that already exist are skipped, never
overwritten, so restoring over a live database or restoring twice is safe. The target database needs the schema
and migrations already applied (`scripts/migrate.ts`); research files need the owner's user row to exist with the
same id. Verified locally: the 18 Dec 2026 market file (37,731 rows) restored into an empty database in 2 s,
identical table by table to the source.

## Storage

With everything kept, live per-contract F&O history adds about 5 MB per session and backups about 1.8 MB, roughly
1.7 GB a year in total on Neon. Check this against the Neon plan's storage allowance.
