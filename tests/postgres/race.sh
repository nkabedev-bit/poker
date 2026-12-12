# Sourced only inside the private cluster in scripts/test-games-db.sh.
# Hold a seat open in one connection while another desk tries the same player.
sql <<'SQL'
insert into game_templates(id,name,config) values ('12000000-0000-0000-0000-000000000000','Test',
 '{"version":1,"title":"Test","minutes":80,"stack":20000,"settings":{"tablesCount":1},"points":{},"prizes":[],
 "levels":[{"level_order":1,"small_blind":100,"big_blind":200,"ante":200,"is_break":false,
 "duration_seconds":600,"double_reentry_available":true,"reentry_closes":false}]}');
insert into tournament_events(id,title,starts_at,game_template_id,is_published,late_entry_stage)
  select ('12000000-0000-0000-0000-00000000000'||i)::uuid, 'Игра '||i, now(),
    '12000000-0000-0000-0000-000000000000'::uuid,true,'level:1' from generate_series(1,2) i;
SQL
sql > "$work/first" <<SQL &
begin;
select append_tournament_player('12000000-0000-0000-0000-000000000001',
 '{"name":"Test","id":"p1","accountId":"resident","status":"active","seat":2}',1,1,9);
\! touch "$work/ready"
select pg_sleep(0.6);
commit;
SQL
first=$!
for i in {1..100}; do
  if [[ -f "$work/ready" ]]; then break; fi
  sleep 0.02
done
test -f "$work/ready"
if sql > "$work/second" 2>&1 <<'SQL'
select append_tournament_player('12000000-0000-0000-0000-000000000002',
 '{"name":"Test","id":"p2","accountId":"resident","status":"active","seat":2}',1,1,9);
SQL
then
  echo 'Both desks seated the same player' >&2
  exit 1
fi
wait "$first"
grep -q 'Игрок уже участвует' "$work/second"
echo 'Concurrent desks OK'
