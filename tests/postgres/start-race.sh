# Sourced after restoring the local snapshot. Two starts must serialize at the club gate.
sql > "$work/started" <<SQL &
begin;
update timer_state set status='running',level_started_at=now(),registration_closes_at=null
  where tournament_id='12000000-0000-0000-0000-000000000001';
\! touch "$work/start-ready"
select pg_sleep(0.6);
commit;
SQL
first=$!
for i in {1..100}; do
  if [[ -f "$work/start-ready" ]]; then break; fi
  sleep 0.02
done
test -f "$work/start-ready"
if sql > "$work/rejected" 2>&1 <<'SQL'
update timer_state set status='running',level_started_at=now(),registration_closes_at=null
  where tournament_id='12000000-0000-0000-0000-000000000002';
SQL
then
  echo 'Both desks started with parallel games disabled' >&2
  exit 1
fi
wait "$first"
grep -q 'Нельзя запустить' "$work/rejected"
sql <<'SQL'
update game_control set parallel_enabled=true;
update timer_state set status='running',level_started_at=now(),registration_closes_at=null
  where tournament_id='12000000-0000-0000-0000-000000000002';
do $$
begin
  assert (select count(*)=2 from game_runs);
  assert (select count(*)=2 from timer_state where status='running');
end $$;
SQL
echo 'Concurrent starts OK'
