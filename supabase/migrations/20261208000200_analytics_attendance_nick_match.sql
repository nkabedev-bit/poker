-- Resolve account_id for historical tournament_results rows (May–August) that have no
-- telegram_id or battle_pass_account_id by falling back to unique nickname_key and
-- nickname_changes.old_key, merging pre-September and post-September history per player.

create or replace function public.analytics_attendance_entries(p_from timestamptz, p_to timestamptz)
returns table (
  account_id uuid,
  player_name text,
  game_start timestamptz,
  game_title text,
  place integer,
  knockouts numeric,
  rebuys integer,
  early boolean,
  career_game_number integer,
  next_game_start timestamptz
)
language sql stable set search_path = ''
as $$
  with unique_nick as (
    select nickname_key, min(id::text)::uuid as id
    from public.client_bot_users
    where nickname_key is not null and nickname_key <> ''
    group by nickname_key
    having count(*) = 1
  ), unique_old_nick as (
    select old_key, min(user_id::text)::uuid as user_id
    from public.nickname_changes
    where old_key is not null and old_key <> ''
    group by old_key
    having count(distinct user_id) = 1
  ), raw as (
    select
      coalesce(r.battle_pass_account_id, c_tg.id, c_nick.id, c_old.user_id) as account_id,
      coalesce(
        coalesce(r.battle_pass_account_id, c_tg.id, c_nick.id, c_old.user_id)::text,
        'name:' || lower(btrim(r.player_name))
      ) as player_key,
      r.started_at,
      coalesce(nullif(btrim(r.title), ''), 'Турнир') as game_title,
      r.place,
      greatest(coalesce(r.knockouts, 0), 0) as knockouts,
      coalesce(r.rebuys, 0) as rebuys,
      coalesce(r.battle_pass_early, false) as early,
      nullif(btrim(r.player_name), '') as raw_name
    from public.tournament_results r
    left join public.client_bot_users c_tg on c_tg.telegram_id = r.telegram_id
    left join unique_nick c_nick
      on r.battle_pass_account_id is null
      and c_tg.id is null
      and c_nick.nickname_key = regexp_replace(lower(r.player_name), '[^a-z0-9а-яё]', '', 'g')
    left join unique_old_nick c_old
      on r.battle_pass_account_id is null
      and c_tg.id is null
      and c_nick.id is null
      and c_old.old_key = regexp_replace(lower(r.player_name), '[^a-z0-9а-яё]', '', 'g')
    where r.source = 'app'
      or (r.source = 'import' and r.played_on >= date '2026-05-01' and r.played_on < date '2026-09-01')
  ), games as (
    select
      player_key,
      account_id,
      started_at,
      coalesce(max(nullif(game_title, 'Турнир')), 'Турнир') as game_title,
      min(place) as place,
      sum(knockouts) as knockouts,
      sum(rebuys)::integer as rebuys,
      bool_or(early) as early,
      max(raw_name) as raw_name
    from raw
    group by player_key, account_id, started_at
  ), career as (
    select
      g.*,
      row_number() over (partition by g.player_key order by g.started_at)::integer as career_game_number,
      lead(g.started_at) over (partition by g.player_key order by g.started_at) as next_game_start
    from games g
  )
  select
    c.account_id,
    coalesce(nullif(btrim(u.display_name), ''), c.raw_name, 'Без имени') as player_name,
    c.started_at as game_start,
    c.game_title,
    c.place,
    c.knockouts,
    c.rebuys,
    c.early,
    c.career_game_number,
    c.next_game_start
  from career c
  left join public.client_bot_users u on u.id = c.account_id
  where c.started_at >= p_from and c.started_at < p_to
$$;

create or replace function public.analytics_attendance_lapsed(
  p_as_of timestamptz,
  p_min_games integer default 3,
  p_inactive_days integer default 14
)
returns table (
  account_id uuid,
  player_name text,
  total_games integer,
  last_game_start timestamptz,
  days_since_last integer
)
language sql stable set search_path = ''
as $$
  with unique_nick as (
    select nickname_key, min(id::text)::uuid as id
    from public.client_bot_users
    where nickname_key is not null and nickname_key <> ''
    group by nickname_key
    having count(*) = 1
  ), unique_old_nick as (
    select old_key, min(user_id::text)::uuid as user_id
    from public.nickname_changes
    where old_key is not null and old_key <> ''
    group by old_key
    having count(distinct user_id) = 1
  ), player_games as (
    select
      coalesce(r.battle_pass_account_id, c_tg.id, c_nick.id, c_old.user_id) as account_id,
      count(distinct r.started_at)::integer as total_games,
      max(r.started_at) as last_game_start
    from public.tournament_results r
    left join public.client_bot_users c_tg on c_tg.telegram_id = r.telegram_id
    left join unique_nick c_nick
      on r.battle_pass_account_id is null
      and c_tg.id is null
      and c_nick.nickname_key = regexp_replace(lower(r.player_name), '[^a-z0-9а-яё]', '', 'g')
    left join unique_old_nick c_old
      on r.battle_pass_account_id is null
      and c_tg.id is null
      and c_nick.id is null
      and c_old.old_key = regexp_replace(lower(r.player_name), '[^a-z0-9а-яё]', '', 'g')
    where (
      r.source = 'app'
      or (r.source = 'import' and r.played_on >= date '2026-05-01' and r.played_on < date '2026-09-01')
    )
      and coalesce(r.battle_pass_account_id, c_tg.id, c_nick.id, c_old.user_id) is not null
    group by 1
  )
  select
    pg.account_id,
    coalesce(nullif(btrim(u.display_name), ''), 'Без имени') as player_name,
    pg.total_games,
    pg.last_game_start,
    greatest(0, floor(extract(epoch from (p_as_of - pg.last_game_start)) / 86400.0))::integer as days_since_last
  from player_games pg
  join public.client_bot_users u on u.id = pg.account_id
  where pg.total_games >= p_min_games
    and pg.last_game_start < p_as_of - make_interval(days => p_inactive_days)
    and pg.last_game_start >= p_as_of - interval '180 days'
  order by pg.total_games desc, pg.last_game_start desc
$$;

revoke all on function public.analytics_attendance_entries(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.analytics_attendance_entries(timestamptz, timestamptz) to service_role;
revoke all on function public.analytics_attendance_lapsed(timestamptz, integer, integer) from public, anon, authenticated;
grant execute on function public.analytics_attendance_lapsed(timestamptz, integer, integer) to service_role;
