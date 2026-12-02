#!/usr/bin/env bash
# chlauncher one-command server deploy — runs ON the VPS.
#
# What it does:
#   1. First run: converts /opt/chlauncher into a git checkout. Untracked
#      files (.env, apps/server/data/, static/, node_modules) are preserved —
#      git only writes paths tracked in origin/main.
#   2. Fast-forwards to origin/main (or a given ref), installs production
#      deps, restarts the units and health-checks /api/health.
#   3. On a failed health check rolls back to the previous revision and
#      restarts again (the previous rev is re-checked too).
#
# Usage (as root):
#   bash /opt/chlauncher/tools/vps/deploy.sh [ref]
#
# Private-repo auth: once the GitHub repo goes private, drop a read-only
# token into /opt/chlauncher/.github-token (chmod 600, root-owned). It is
# used for fetch auth without being persisted into the git config.

set -euo pipefail

APP_DIR="${APP_DIR:-/opt/chlauncher}"
REF="${1:-main}"
REPO="github.com/HOGAky/chlauncher.git"
TOKEN_FILE="$APP_DIR/.github-token"
SERVICE_USER=chlauncher
HEALTH_URL="http://127.0.0.1:8787/api/health"

clone_url() {
  if [ -s "$TOKEN_FILE" ]; then
    printf 'https://x-access-token:%s@%s' "$(cat "$TOKEN_FILE")" "$REPO"
  else
    printf 'https://%s' "$REPO"
  fi
}

say() { echo "[deploy] $*"; }

[ "$(id -u)" = "0" ] || { echo "run as root" >&2; exit 1; }
# The tree is owned by the service user but git runs as root — mark the
# path safe once instead of fighting "dubious ownership" on every command.
git config --global --get-all safe.directory 2>/dev/null | grep -qx "$APP_DIR" \
  || git config --global --add safe.directory "$APP_DIR"
cd "$APP_DIR"

# ---------------------------------------------------------------- git checkout
if ! git rev-parse -q --verify HEAD >/dev/null 2>&1; then
  say "converting $APP_DIR into a git checkout (.env/data/static survive)"
  [ -d .git ] || git init -q
  git remote remove origin 2>/dev/null || true
  git remote add origin "$(clone_url)"
  git fetch -q origin main
  # reset --hard (not checkout): every repo file already exists here as
  # UNTRACKED from the archive install — plain checkout refuses to clobber
  # them, reset rewrites everything in the target tree and leaves real
  # untracked-only paths (.env, data/, static/, node_modules) untouched.
  git symbolic-ref HEAD refs/heads/main 2>/dev/null || true
  git reset -q --hard origin/main
fi
git remote set-url origin "$(clone_url)"

PREV="$(git rev-parse HEAD 2>/dev/null || echo '')"
say "fetching origin"
git fetch -q origin --prune

TARGET="$REF"
case "$REF" in
  main|master) TARGET="origin/$REF" ;;
esac
git checkout -qf "$TARGET"
NEW="$(git rev-parse HEAD)"
say "checked out ${NEW:0:10} (was ${PREV:0:10})"

# ------------------------------------------------------------------- deps+own
install_deps() {
  # Root-level workspaces install (hoisted) — matches the initial install.
  npm ci --omit=dev --no-audit --no-fund -s || npm install --omit=dev --no-audit --no-fund -s
  chown -R "$SERVICE_USER:$SERVICE_USER" "$APP_DIR"
  # Token stays root-only even inside a chlauncher-owned tree.
  [ -f "$TOKEN_FILE" ] && { chown root:root "$TOKEN_FILE"; chmod 600 "$TOKEN_FILE"; } || true
}

# tgadmin restarts DELAYED + detached: when the deploy itself was triggered
# from the admin bot (/deploy), an immediate restart kills the bot's cgroup —
# including this very deploy script. The lag lets deploy.sh finish and the
# bot deliver its report; the bot then comes back on the new code.
restart_tgadmin_delayed() {
  systemctl is-enabled chlauncher-tgadmin >/dev/null 2>&1 || return 0
  nohup bash -c 'sleep 8; systemctl restart chlauncher-tgadmin' >/dev/null 2>&1 &
  disown 2>/dev/null || true
}

restart_units() {
  systemctl restart chlauncher-server
  systemctl restart chlauncher-tgbot || true
  restart_tgadmin_delayed
}

# Self-healing ops state — deploy runs as root, so it is the natural place
# to repair whatever drifted since install.sh:
#  1. sudoers for the admin bot (kept in sync with tools/vps/install.sh).
#  2. maintenance oneshots (cleanup/backup/watchdog) — a past failure
#     (e.g. the Windows-exec-bit incident) leaves them in `failed` until
#     the next timer tick; reset + start them once so they heal NOW.
sync_ops() {
  local sudoers=/etc/sudoers.d/chlauncher-tgadmin-restart
  cat > "$sudoers" <<'SUD'
chlauncher ALL=(root) NOPASSWD: /usr/bin/systemctl restart chlauncher-server, /usr/bin/systemctl restart chlauncher-tgbot, /usr/bin/systemctl restart chlauncher-tgadmin, /usr/bin/systemctl start chlauncher-cleanup.service, /usr/bin/systemctl start chlauncher-backup.service, /usr/bin/systemctl start chlauncher-watchdog.service, /opt/chlauncher/tools/vps/chlauncher-cleanup.sh, /opt/chlauncher/tools/vps/chlauncher-cleanup.sh *, /opt/chlauncher/tools/backup-db.sh, /usr/bin/journalctl --vacuum-time=*, /usr/bin/apt-get clean, /usr/bin/apt-get autoremove -y, /opt/chlauncher/tools/vps/deploy.sh
SUD
  chmod 0440 "$sudoers"
  if visudo -cf "$sudoers" >/dev/null 2>&1; then
    say "sudoers synced"
  else
    rm -f "$sudoers"
    say "WARNING: sudoers invalid — removed, admin-bot sudo is degraded"
  fi
  # Unit files drift too — sync them; daemon-reload picks the change up
  # and the delayed tgadmin restart applies it.
  local unit
  for unit in chlauncher-tgadmin.service chlauncher-server.service chlauncher-tgbot.service; do
    if [ -f "tools/vps/$unit" ] && ! cmp -s "tools/vps/$unit" "/etc/systemd/system/$unit" 2>/dev/null; then
      cp "tools/vps/$unit" "/etc/systemd/system/$unit"
      say "unit synced: $unit"
    fi
  done
  systemctl daemon-reload
  systemctl reset-failed chlauncher-cleanup.service chlauncher-backup.service chlauncher-watchdog.service 2>/dev/null || true
  for u in chlauncher-cleanup chlauncher-backup chlauncher-watchdog; do
    systemctl start "$u.service" 2>/dev/null || true
  done
}

healthy() {
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    sleep 1.5
    if curl -sf -m 4 "$HEALTH_URL" 2>/dev/null | grep -q '"ok":true'; then
      return 0
    fi
  done
  return 1
}

say "installing dependencies"
install_deps
say "syncing ops state (sudoers + maintenance units)"
sync_ops
say "restarting units"
restart_units

if healthy; then
  say "health OK — deployed ${NEW:0:10}"
  exit 0
fi

# --------------------------------------------------------------- rollback
say "health FAILED — rolling back to ${PREV:0:10}"
if [ -n "$PREV" ]; then
  git checkout -qf "$PREV"
  install_deps
  restart_units
  if healthy; then
    say "rollback healthy — investigate the failed revision before redeploying"
    exit 1
  fi
  say "rollback ALSO unhealthy — check journalctl -u chlauncher-server"
  exit 2
fi
say "no previous revision to roll back to"
exit 2
