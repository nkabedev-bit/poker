-- psql -X -Atq -v ON_ERROR_STOP=1 -v pairs='[["Player","Opponent"]]' -f table_time.sql
-- Export only shared tournaments and the two relevant table numbers. All times are
-- seconds from midnight of the tournament date in Moscow (may exceed 86400).
begin read only;
with
requested as (
  select distinct
    regexp_replace(lower(pair->>0),'[^а-яёa-z0-9]','','g') as player,
    regexp_replace(lower(pair->>1),'[^а-яёa-z0-9]','','g') as peer
  from jsonb_array_elements(:'pairs'::jsonb) q(pair)
),
participants as (
  select player as nick from requested union select peer from requested
),
accounts as (
  select p.nick, u.id, u.telegram_id
  from participants p left join client_bot_users u on u.nickname_key=p.nick
),
aliases as (
  select nick, nick as alias from accounts
  union select a.nick, c.old_key from nickname_changes c join accounts a on a.id=c.user_id
),
-- A roster may predate Telegram registration and the switch to account IDs.
games as (
  select distinct played_on, started_at, tournament_id
  from tournament_results where played_on between '2026-01-01' and '2026-12-31'
),
windows as (
  select *, (played_on::timestamp at time zone 'Europe/Moscow') as midnight,
    count(*) over (partition by played_on) as parallel,
    lead(started_at) over (partition by tournament_id order by started_at) as next_start,
    (started_at at time zone 'UTC')::time=time '12:00' as imported
  from games
),
pair_games as (
  select w.*, q.player,q.peer, a.place=1 as player_won, b.place=1 as peer_won
  from requested q
  join tournament_results a on a.player_key=q.player
  join tournament_results b on b.started_at=a.started_at and b.player_key=q.peer
  join windows w on w.started_at=a.started_at
  where q.player<>q.peer
),
-- Aggregate the before/after rosters once per event even if many pairs played.
events as materialized (
  select w.started_at, e.recorded_at, e.id, side,
    max(coalesce(known.nickname_key, names.nick)) filter (
      where side='B' and not coalesce(e.uses_reentry,false)
        and seat->>'id'=e.eliminated_id::text
    ) as exited,
    coalesce(jsonb_object_agg(coalesce(known.nickname_key, names.nick), seat->>'table')
      filter (where seat->>'status'='active' and seat->>'table' ~ '^[1-9][0-9]*$'
        and coalesce(known.nickname_key, names.nick) is not null), '{}'::jsonb) as seating
  from windows w
  join bounty_log e on not e.cancelled
    and (w.tournament_id=e.tournament_id or (w.tournament_id is null and w.parallel=1))
    and e.recorded_at>=case when w.imported then w.midnight+interval '7 hours' else w.started_at end
    and e.recorded_at<least(w.midnight+interval '31 hours',w.next_start)
  cross join lateral (values ('B',e.players_before::jsonb),('A',e.players_after::jsonb)) r(side,roster)
  cross join lateral jsonb_array_elements(roster) seat
  left join client_bot_users known on known.id::text=seat->>'accountId'
  left join aliases names on names.alias=regexp_replace(lower(seat->>'name'),'[^а-яёa-z0-9]','','g')
  where exists (select from pair_games pg where pg.started_at=w.started_at)
  group by w.started_at,e.recorded_at,e.id,side
),
observations as (
  select p.player,p.peer,p.started_at,
    jsonb_object_agg(e.exited,extract(epoch from e.recorded_at-p.midnight) order by e.recorded_at)
      filter(where e.exited in (p.player,p.peer)) as exits,
    json_agg(json_build_array(
    extract(epoch from e.recorded_at-p.midnight),e.side,
    (e.seating->>p.player)::int,(e.seating->>p.peer)::int
  ) order by e.recorded_at,e.id,e.side desc) as samples
  from pair_games p join events e using (started_at)
  group by p.player,p.peer,p.started_at
),
intervals as (
  select g.tournament_id,g.started_at,a.nick,i.started_at as joined,i.ended_at as finished
  from lucky_wheel_games g join lucky_wheel_play_intervals i on g.id=i.game_id
  join accounts a on a.id=i.account_id
  where i.ended_at>i.started_at
)
select json_build_object('player',p.player,'peer',p.peer,'date',p.played_on,'game',p.started_at,
  'start',case when not p.imported then extract(epoch from p.started_at-p.midnight) end,
  'winner',case when p.player_won then p.player when p.peer_won then p.peer end,
  'exits',coalesce(o.exits,'{}'::jsonb),
  'samples',coalesce(o.samples,'[]'::json),
  'intervals',coalesce((select json_agg(json_build_array(i.nick,
    extract(epoch from i.joined-p.midnight),extract(epoch from i.finished-p.midnight)) order by i.joined)
    from intervals i where i.tournament_id=p.tournament_id
      and i.nick in (p.player,p.peer) and abs(extract(epoch from i.started_at-p.started_at))<60),'[]'::json))
from pair_games p left join observations o using (player,peer,started_at)
order by p.player,p.peer,p.started_at;
rollback;
