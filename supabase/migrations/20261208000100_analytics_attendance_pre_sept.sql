-- Include May–August 2026 Google Sheets imported games in Attendance analytics
-- without touching September+ exact app data.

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
  with raw as (
    select
      coalesce(r.battle_pass_account_id, c.id) as account_id,
      coalesce(
        coalesce(r.battle_pass_account_id, c.id)::text,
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
    left join public.client_bot_users c on c.telegram_id = r.telegram_id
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

revoke all on function public.analytics_attendance_entries(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.analytics_attendance_entries(timestamptz, timestamptz) to service_role;
