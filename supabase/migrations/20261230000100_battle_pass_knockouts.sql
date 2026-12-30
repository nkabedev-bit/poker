-- The award job also checks last week. Keep finished weeks on their original rules.
create or replace function public.analytics_battle_pass_task_progress(p_from timestamptz, p_to timestamptz, p_task text)
returns table (
  account_id uuid, player_name text, week_start timestamptz, game_start timestamptz,
  game_title text, task_id text, metric text, target integer, game_value numeric,
  result_value numeric, games_played integer, completed boolean
)
language sql stable set search_path = ''
as $$
  select p.account_id, p.player_name, p.week_start, p.game_start, p.game_title, t.task_id, t.metric, t.target,
    t.game_value, t.result_value, p.games_played,
    case when t.metric = 'place' then coalesce(t.result_value <= t.target, false)
      else t.result_value >= t.target end
  from public.analytics_battle_pass_player_games(p_from, p_to) p
  cross join lateral (
    select 'knockouts-' || k.target as task_id, 'knockouts' as metric, k.target,
      p.game_knockouts as game_value, p.week_knockouts as result_value
    from unnest(case when p.week_start >= timestamptz '2026-12-28 12:00:00+03'
      then array[2, 4, 6] else array[3, 6, 9] end) as k(target)
    union all
    values
    ('visits-2', 'visits', 2, 1::numeric, p.games_played::numeric),
    ('visits-4', 'visits', 4, 1::numeric, p.games_played::numeric),
    ('top-20', 'place', 20, p.game_place::numeric, p.week_place::numeric),
    ('top-10', 'place', 10, p.game_place::numeric, p.week_place::numeric),
    ('top-3', 'place', 3, p.game_place::numeric, p.week_place::numeric),
    ('early', 'early', 1, p.game_early::integer::numeric, p.week_early::integer::numeric)
  ) t
  where p_task is null or t.task_id = p_task
$$;
