#!/bin/sh
# TradestxPro daily data backups: off-site copy for a shared host (MilesWeb cPanel/mPanel, any Linux with curl).
# Needs only sh, curl, sha256sum, awk. No Node.js, PHP or database.
#
# Setup (once): put this file and a token file in your home directory, outside public_html:
#   ~/txp-backup/backup-pull.sh        (this script, chmod 700)
#   ~/txp-backup/token                 (one line: the BACKUP_TOKEN value from Vercel, chmod 600)
# Cron (daily, e.g. 21:45 IST):
#   sh ~/txp-backup/backup-pull.sh >> ~/txp-backup/pull.log 2>&1
#
# Each new file is downloaded to ~/txp-backup/data/<year>/<kind>/tradestxpro-<kind>-<date>.ndjson.gz, its SHA-256
# checked against the server's, and only then confirmed to the server (which may later clear its own copy). A file
# whose checksum does not match is deleted and never confirmed. When the server rebuilt a day, the older copy is
# kept as ...-v<old>.ndjson.gz. Nothing already saved is ever deleted.
set -u
DIR="${TXP_BACKUP_DIR:-$HOME/txp-backup}"
URL="${TXP_BACKUP_URL:-https://www.tradestxpro.com}"
TOKEN_FILE="${TXP_BACKUP_TOKEN_FILE:-$DIR/token}"
DATA="$DIR/data"
INDEX="$DATA/index.tsv"   # d kind version sha256 bytes saved_at

[ -r "$TOKEN_FILE" ] || { echo "$(date -u +%FT%TZ) token file $TOKEN_FILE not found"; exit 2; }
TOKEN=$(tr -d ' \r\n' < "$TOKEN_FILE")
[ "${#TOKEN}" -ge 32 ] || { echo "$(date -u +%FT%TZ) token is shorter than 32 characters"; exit 2; }
mkdir -p "$DATA" && touch "$INDEX"
HDR="$DIR/.auth"; umask 077; printf 'Authorization: Bearer %s\n' "$TOKEN" > "$HDR"   # header file: the token never appears in the process list

get() { curl -sS --fail --retry 4 --retry-delay 5 --max-time 300 -H @"$HDR" "$@"; }

LIST=$(get "$URL/api/backup/daily?format=tsv") || { echo "$(date -u +%FT%TZ) could not read the backup list"; rm -f "$HDR"; exit 1; }
TAB=$(printf '\t')
echo "$LIST" | while IFS="$TAB" read -r d kind version sha bytes onserver; do
  [ -n "${d:-}" ] || continue
  rel="${d%%-*}/$kind/tradestxpro-$kind-$d.ndjson.gz"; f="$DATA/$rel"
  known=$(awk -F'\t' -v d="$d" -v k="$kind" '$1==d && $2==k {v=$3" "$4} END {print v}' "$INDEX")
  if [ -f "$f" ] && [ "${known#* }" = "$sha" ]; then
    # Already saved: (re)confirm, which is harmless and covers a confirmation that failed last time.
    get -X POST "$URL/api/backup/daily?d=$d&kind=$kind&sha256=$sha" -o /dev/null || true
    continue
  fi
  if [ "$onserver" != "1" ]; then echo "$(date -u +%FT%TZ) $rel: not on the server any more and not in this copy"; continue; fi
  mkdir -p "$(dirname "$f")"
  if ! get "$URL/api/backup/daily?d=$d&kind=$kind" -o "$f.part"; then echo "$(date -u +%FT%TZ) $rel: download failed"; rm -f "$f.part"; continue; fi
  got=$(sha256sum "$f.part" | awk '{print $1}')
  if [ "$got" != "$sha" ]; then echo "$(date -u +%FT%TZ) $rel: CHECKSUM MISMATCH, not saved"; rm -f "$f.part"; continue; fi
  if [ -f "$f" ] && [ -n "$known" ]; then mv "$f" "${f%.ndjson.gz}-v${known%% *}.ndjson.gz"; fi
  mv "$f.part" "$f"
  awk -F'\t' -v d="$d" -v k="$kind" '!($1==d && $2==k)' "$INDEX" > "$INDEX.tmp" && mv "$INDEX.tmp" "$INDEX"
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$d" "$kind" "$version" "$sha" "$bytes" "$(date -u +%FT%TZ)" >> "$INDEX"
  if get -X POST "$URL/api/backup/daily?d=$d&kind=$kind&sha256=$sha" -o /dev/null; then c="confirmed"; else c="saved, confirmation failed (retried next run)"; fi
  echo "$(date -u +%FT%TZ) $rel: $bytes bytes, $c"
done
rm -f "$HDR"
echo "$(date -u +%FT%TZ) done. Files: $(find "$DATA" -name '*.ndjson.gz' | wc -l), size: $(du -sh "$DATA" | awk '{print $1}')"
