#!/usr/bin/env bash
# Nightly backup of Nacvik's SQLite database: practice, agents and the real-money records (orders,
# deposits, withdrawals, encrypted agent keys). Safe while the web app and the engine are writing: it takes
# SQLite's online backup (better-sqlite3's db.backup(), one consistent snapshot) and never copies the file,
# which can miss what is still in the WAL or catch it half-written. The copy is checked (integrity_check),
# gzipped and made readable by its owner only (600). 14 days of copies are kept, also of the ones made by
# hand before an update, which stand beside the database (<DB_FILE>.bak-…): the privacy page says so. One
# line per run: the copy's name and size, or why it failed.
#
#   scripts/backup-db.sh
#
# Settings, all optional:
#   DB_FILE     the database         default <repo>/var/parallaxpay.db, as the app and the engine use
#   BACKUP_DIR  where copies go      default /home/ubuntu/backups/parallaxpay-solana
#   KEEP_DAYS   days of copies kept  default 14
#   NODE_BIN    the node to run      default Node 22.23.2 from nvm, the one pm2 runs and npm ci builds with
#
# Cron on the VM (the lead installs it; nothing here does). Run it once by hand first: that makes the
# folder the log goes in.
#   17 3 * * * /home/ubuntu/parallaxpay-solana/scripts/backup-db.sh >> /home/ubuntu/backups/parallaxpay-solana/backup.log 2>&1
#
# Restore, on the VM:
#   pm2 stop pp-solana-engine pp-solana-web
#   cd /home/ubuntu/parallaxpay-solana
#   old=var/before-restore-$(date -u +%Y%m%d-%H%M%S) && mkdir -p "$old" && mv var/parallaxpay.db* "$old"/
#   gunzip -c /home/ubuntu/backups/parallaxpay-solana/parallaxpay-YYYYMMDD-HHMMSSZ.db.gz > var/parallaxpay.db
#   chmod 600 var/parallaxpay.db
#   pm2 start pp-solana-web pp-solana-engine
# The old database moves with its -wal and -shm files, so it stays whole should you want it back.
# Agent keys stay encrypted in a copy with LIVE_KEY_SECRET, which lives in .env.local and never in a
# backup: a restored copy opens them only beside the same .env.local.
set -euo pipefail
umask 077

fail() {
  echo "backup failed $(date -u +%Y-%m-%dT%H:%M:%SZ): $*" >&2
  exit 1
}

REPO="$(cd "$(dirname "$0")/.." && pwd)"
DB_FILE="${DB_FILE:-$REPO/var/parallaxpay.db}"
BACKUP_DIR="${BACKUP_DIR:-/home/ubuntu/backups/parallaxpay-solana}"
KEEP_DAYS="${KEEP_DAYS:-14}"

[[ "$KEEP_DAYS" =~ ^[1-9][0-9]*$ ]] || fail "KEEP_DAYS must be a whole number of days, 1 or more"
[ -f "$DB_FILE" ] || fail "no database at $DB_FILE"
DB_FILE="$(cd "$(dirname "$DB_FILE")" && pwd)/$(basename "$DB_FILE")"

# cron's PATH is bare: use the node pm2 runs (ecosystem.config.cjs), whose build of better-sqlite3 is the
# one in node_modules; else node on PATH; else the newest from nvm.
pick_node() {
  local nvm="${HOME:-/home/ubuntu}/.nvm/versions/node"
  if [ -x "$nvm/v22.23.2/bin/node" ]; then echo "$nvm/v22.23.2/bin/node"; return; fi
  if command -v node 2>/dev/null; then return; fi
  ls -d "$nvm"/*/bin/node 2>/dev/null | sort -V | tail -n 1
}
NODE_BIN="${NODE_BIN:-$(pick_node || true)}"
[ -n "$NODE_BIN" ] && [ -x "$NODE_BIN" ] || fail "node not found: set NODE_BIN"
command -v gzip >/dev/null 2>&1 || fail "gzip not found"

mkdir -p "$BACKUP_DIR" 2>/dev/null || fail "can't make $BACKUP_DIR"
BACKUP_DIR="$(cd "$BACKUP_DIR" && pwd)"

# One run at a time. flock is on the VM; where it's missing (macOS) runs just aren't guarded.
if command -v flock >/dev/null 2>&1; then
  exec 9>"$BACKUP_DIR/.lock"
  if ! flock -n 9; then
    echo "backup skipped $(date -u +%Y-%m-%dT%H:%M:%SZ): another backup is still running"
    exit 0
  fi
fi

NAME="parallaxpay-$(date -u +%Y%m%d-%H%M%SZ).db.gz"
TMP="$BACKUP_DIR/.${NAME%.gz}.part"   # the plain copy while it's made and checked
PART="$BACKUP_DIR/.$NAME.part"        # the gzip while it's written
trap 'rm -f "$TMP" "$TMP-journal" "$TMP-wal" "$TMP-shm" "$PART"' EXIT
trap 'exit 1' HUP INT TERM
# Partial files from a run that was killed outright.
find "$BACKUP_DIR" -maxdepth 1 -type f -name '.parallaxpay-*.part*' -mmin +720 -delete 2>/dev/null || true

# The online backup in a single step, so it's one consistent snapshot that a write elsewhere can't restart
# (in WAL mode the app's and the engine's writes aren't held up meanwhile). Then the copy becomes a plain
# one-file database (journal_mode DELETE; the app turns WAL back on when it opens it) and is checked.
# Run from the repo, so better-sqlite3 comes from its node_modules.
if ! ERR=$(cd "$REPO" && nice -n 10 "$NODE_BIN" -e '
  const Database = require("better-sqlite3")
  const [src, dst] = process.argv.slice(1)
  const db = new Database(src, { readonly: true, fileMustExist: true, timeout: 10000 })
  db.backup(dst, { progress: () => 0x7fffffff })
    .then(() => {
      db.close()
      const copy = new Database(dst, { fileMustExist: true })
      copy.pragma("journal_mode = DELETE")
      const ok = copy.pragma("integrity_check", { simple: true })
      copy.close()
      if (ok !== "ok") throw new Error(`the copy fails integrity_check: ${ok}`)
    })
    .catch(e => {
      console.error(e instanceof Error ? e.message : String(e))
      process.exit(1)
    })
' "$DB_FILE" "$TMP" 2>&1); then
  fail "the online backup didn't complete: $(printf '%s' "$ERR" | tr '\n' ' ' | cut -c1-300)"
fi

if ! ERR=$(nice -n 10 gzip -c "$TMP" 2>&1 >"$PART"); then fail "gzip failed: $ERR"; fi
chmod 600 "$PART"
mv -f "$PART" "$BACKUP_DIR/$NAME"
rm -f "$TMP"

# Keep KEEP_DAYS days of copies: older than that, less an hour for cron's timing, they go.
NOTE=""
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'parallaxpay-*.db.gz' -mmin +$((KEEP_DAYS * 1440 - 60)) -delete 2>/dev/null ||
  NOTE=" (old copies couldn't be removed)"
find "$(dirname "$DB_FILE")" -maxdepth 1 -type f -name "$(basename "$DB_FILE").bak-*" -mmin +$((KEEP_DAYS * 1440 - 60)) -delete 2>/dev/null ||
  NOTE=" (old copies couldn't be removed)"

BYTES=$(wc -c <"$BACKUP_DIR/$NAME" | tr -d ' ')
SIZE=$(awk -v b="$BYTES" 'BEGIN { if (b >= 1048576) printf "%.1f MB", b / 1048576; else if (b >= 1024) printf "%.0f KB", b / 1024; else printf "%d bytes", b }')
echo "$NAME $SIZE$NOTE"
