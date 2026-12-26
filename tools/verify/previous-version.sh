#!/usr/bin/env bash
# Whether there is a way back from this version (audit 2026-12-18, R-04).
#
#   tools/verify/previous-version.sh [git-ref]
#
# A bad release is undone by starting the previous image over the schema the new one left: migrations
# are not reverted, because several of them would destroy fiscal evidence (docs/operacion/
# releases-y-reversion.md). That only works while every migration leaves in place what the previous
# version still uses, and nothing but the previous version can say so. This runs it: its own code,
# with its own dependencies and its own probes, over a database migrated by this tree.
#
# The previous version is the last published one (a `vX.Y.Z` tag) or, while there is none, the commit
# this branch starts from. Name another with the argument.
#
# When it fails: keep the column, table or type the message names, stop using it, and list it in
# tools/db/awaiting-removal.json; the next version drops it.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
export DB_HOST="${DB_HOST:-localhost}" DB_PORT="${DB_PORT:-5432}" DB_USERNAME="${DB_USERNAME:-postgres}"
export PGPASSWORD="${DB_PASSWORD:-}"
# `verify:boot` goes first and alone: it fills the catalogues every other one reads.
probes=(verify:invoicing verify:load verify:collections verify:purchasing verify:journal-api verify:ledger test:approval-flow)
# These run as production runs the previous version: as the application role, under row-level
# security. Its other probes seed their own data and need the owner; these do not. `boot-gate` is its
# TenantIsolationCheck with NODE_ENV=production (tools/verify/previous-version/boot-gate.ts): in a
# deployment that check aborts on a table it does not recognise, which in development it only reports.
app_probes=(boot-gate verify:auth-contract)
app_role="${APP_DB_USERNAME:-virtex_app}"
: "${APP_DB_PASSWORD:?previous-version: set APP_DB_PASSWORD, the password the migrations gave the application role: the previous version is run as production runs it}"

previous() {
  local tag start
  tag="$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' HEAD^ 2>/dev/null || true)"
  if [ -n "$tag" ]; then echo "$tag"; return; fi
  start="$(git merge-base HEAD origin/main)"
  # On main itself the branch starts nowhere: the previous version is what the last merge changed.
  if [ "$start" = "$(git rev-parse HEAD)" ]; then git rev-parse HEAD^1; else echo "$start"; fi
}
ref="${1:-$(previous)}"

work="$(mktemp -d)"
database="${DB_NAME:-virtex}_previous"
name_of() { echo "${database}_$(tr -c 'a-z0-9\n' _ <<<"$1")"; }
admin() { psql -w -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USERNAME" -d postgres -v ON_ERROR_STOP=1 -q -c "$1" 2>&1 | grep -v NOTICE || return "${PIPESTATUS[0]}"; }
drop_all() {
  admin "DROP DATABASE IF EXISTS \"$database\""
  for probe in "${probes[@]}" "${app_probes[@]}"; do admin "DROP DATABASE IF EXISTS \"$(name_of "$probe")\""; done
}
cleanup() {
  cd "$root"
  git worktree remove --force "$work/tree" >/dev/null 2>&1 || true
  rm -rf "$work"
  drop_all >/dev/null 2>&1 || true
}
trap cleanup EXIT

# Run one thing with its output kept, and show the end of it when it fails.
step() {
  local log="$work/$1.log"
  shift
  "$@" >"$log" 2>&1 </dev/null || { tail -40 "$log"; return 1; }
}
install() {
  cd "$work/tree" &&
    PUPPETEER_SKIP_DOWNLOAD=1 HUSKY=0 npm ci --ignore-scripts --no-audit --no-fund &&
    npm rebuild argon2 sharp
}
migrate() {
  drop_all && admin "CREATE DATABASE \"$database\"" && DB_NAME="$database" npm run -s migration:run
}

echo "previous-version: $(git log -1 --format='%h %s' "$ref")"
git worktree add --detach "$work/tree" "$ref" >/dev/null 2>&1
echo "previous-version: migrating a database with this tree, and installing that version's dependencies…"
step install install & installing=$!
step migrate migrate
wait "$installing"

# The previous version's own check, from a file of this tree, run in that one against its code.
mkdir -p "$work/tree/tools/verify/previous-version"
cp "$root/tools/verify/previous-version/boot-gate.ts" "$work/tree/tools/verify/previous-version/boot-gate.ts"
cd "$work/tree"
# One probe over a database of its own, copied from the one that booted. With a third argument, as
# the application role.
run_probe() {
  local probe="$1" db="$2" role="${3:-}" log="$work/${1//:/-}.log" begun=$SECONDS
  local -a command=(npm run -s "$probe") as=()
  [[ "$probe" == test:* ]] && command=(npx jest -c apps/backend/api/jest.config.cts "${probe#test:}")
  [[ "$probe" == boot-gate ]] && command=(env TS_NODE_TRANSPILE_ONLY=true TS_NODE_PROJECT=tools/verify/tsconfig.boot.json
    npx ts-node -r tsconfig-paths/register tools/verify/previous-version/boot-gate.ts)
  [ -n "$role" ] && as=(DB_USERNAME="$role" DB_PASSWORD="$APP_DB_PASSWORD")
  if env DB_NAME="$db" "${as[@]}" "${command[@]}" >"$log" 2>&1 </dev/null; then
    echo "  ✓ $probe${role:+ (as $role)} ($((SECONDS - begun)) s)"
    return
  fi
  touch "$work/failed"
  # What went wrong first: the rest is what followed from it.
  echo "  ✗ $probe${role:+ (as $role)}"$'\n'"$({ grep -E 'error: |✗|●.*›' "$log" || tail -20 "$log"; } | sort -u | head -8 | cut -c1-300 | sed 's/^ */      /')"
}

run_probe verify:boot "$database"
for probe in "${probes[@]}"; do
  copy="$(name_of "$probe")"
  admin "CREATE DATABASE \"$copy\" TEMPLATE \"$database\""
  while [ "$(jobs -rp | wc -l)" -ge "${JOBS:-3}" ]; do wait -n || true; done
  run_probe "$probe" "$copy" &
done
for probe in "${app_probes[@]}"; do
  copy="$(name_of "$probe")"
  admin "CREATE DATABASE \"$copy\" TEMPLATE \"$database\""
  while [ "$(jobs -rp | wc -l)" -ge "${JOBS:-3}" ]; do wait -n || true; done
  run_probe "$probe" "$copy" "$app_role" &
done
wait

if [ -e "$work/failed" ]; then
  echo "previous-version: the previous version does not work over this schema: there would be no way back from this one."
  exit 1
fi
echo "previous-version: OK. The previous version works over this schema."
