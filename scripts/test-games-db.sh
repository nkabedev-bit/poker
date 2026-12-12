#!/usr/bin/env bash
# A disposable PostgreSQL cluster on a private Unix socket, with no network listener.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d /tmp/poker-local.XXXXXXXX)
export PGHOST="$work" PGUSER=postgres PGDATABASE=postgres PGPORT=54423
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS PGPASSWORD
cleanup() {
  pg_ctl -D "$work/data" -m fast -w stop >/dev/null || return
  rm -rf "$work"
}
initdb --no-locale -E UTF8 -U postgres -A trust -D "$work/data" >/dev/null
pg_ctl -D "$work/data" -l "$work/log" -o "-h '' -k $work -p $PGPORT" -w start >/dev/null
trap cleanup EXIT
export PGOPTIONS="-c client_min_messages=warning"
sql() { psql -X -v ON_ERROR_STOP=1 -q "$@"; }
sql -f tests/postgres/base.sql
for migration in supabase/migrations/*_game_*.sql; do
  if [[ -f "$migration" ]]; then sql -f "$migration"; fi
done
for test in tests/postgres/*.test.sql; do sql -f "$test"; done
source tests/postgres/race.sh
pg_dump -Fc -f "$work/snapshot" postgres
createdb replay
pg_restore --exit-on-error -d replay "$work/snapshot"
sql -d replay -f tests/postgres/legacy.test.sql
test "$(sql -d replay -Atc "select count(*) from game_entries where account_id='resident' and active")" = 1
source tests/postgres/start-race.sh
echo 'PostgreSQL OK, restored local snapshot OK'
