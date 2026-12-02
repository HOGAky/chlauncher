#!/usr/bin/env bash
# chlauncher database restore — runs ON the VPS (as root).
#
# Restores apps/server/data/chlauncher.db from a backup archive produced
# by tools/backup-db.sh (the .db.gz files, e.g. the ones mirrored into the
# owner's Telegram chat — download the document there first).
#
# Usage:
#   bash tools/vps/restore-db.sh /path/to/chlauncher-2026-01-01-0315.db.gz
#
# Safety: the live database is copied aside before the swap, the server
# is stopped for the duration and health-checked afterwards.

set -euo pipefail

SRC="${1:?usage: restore-db.sh <backup.db.gz|backup.db>}"
DB="/opt/chlauncher/apps/server/data/chlauncher.db"
HEALTH_URL="http://127.0.0.1:8787/api/health"

[ -f "$SRC" ] || { echo "no such file: $SRC" >&2; exit 1; }
[ "$(id -u)" = "0" ] || { echo "run as root" >&2; exit 1; }

say() { echo "[restore] $*"; }

say "stopping server"
systemctl stop chlauncher-server

if [ -f "$DB" ]; then
  ASIDE="$DB.pre-restore.$(date +%s)"
  cp -a "$DB" "$ASIDE"
  say "live db copied aside: $ASIDE"
fi

TMP="$DB.restore-new"
case "$SRC" in
  *.gz) gunzip -c "$SRC" > "$TMP" ;;
  *)    cp -a "$SRC" "$TMP" ;;
esac

# Sanity: a sqlite file starts with the magic header.
if ! head -c 16 "$TMP" | grep -q "SQLite format 3"; then
  rm -f "$TMP"
  systemctl start chlauncher-server || true
  echo "not a sqlite database: $SRC — server restarted, nothing changed" >&2
  exit 1
fi

chown chlauncher:chlauncher "$TMP"
chmod 0640 "$TMP"
mv -f "$TMP" "$DB"
# Stale WAL/SHM from the pre-restore db must not survive the swap.
rm -f "$DB-shm" "$DB-wal"

say "starting server"
systemctl start chlauncher-server

for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 1.5
  if curl -sf -m 4 "$HEALTH_URL" 2>/dev/null | grep -q '"ok":true'; then
    say "health OK — restore complete"
    exit 0
  fi
done

say "WARNING: server did not pass health after restore — check journalctl -u chlauncher-server"
exit 2
