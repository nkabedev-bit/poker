create or replace function public.read_battle_pass(p_account uuid)
returns jsonb language sql stable set search_path = ''
as $$
  with period as (select public.battle_pass_week(now()) as week)
  select jsonb_build_object(
    'active', now() >= public.battle_pass_launch(),
    'week', period.week,
    'knockouts', coalesce(latest.week_knockouts, 0),
    'games', coalesce(latest.games_played, 0),
    'bestPlace', latest.week_place,
    'completed', coalesce((
      select to_jsonb(p.tasks) from public.battle_pass_progress(period.week) p
      where p.account_id = p_account
    ), '[]'::jsonb),
    'rewards', coalesce((
      select jsonb_agg(r.milestone order by r.milestone) from public.battle_pass_rewards r
      where r.account_id = p_account and r.week_start = period.week
    ), '[]'::jsonb),
    'spins', public.lucky_wheel_balance(p_account),
    'lastPrize', (select prize from public.lucky_wheel_draws where account_id = p_account
      order by created_at desc limit 1),
    'gameMinutes', public.lucky_wheel_game_minutes(p_account, period.week, false),
    'gameTimeSpinEarned', exists (
      select 1 from public.lucky_wheel_game_time_awards where account_id = p_account and week_start = period.week
    )
  ) from period
  left join lateral (
    select g.week_knockouts, g.games_played, g.week_place
    from public.analytics_battle_pass_player_games(period.week, period.week + interval '168 hours') g
    where g.account_id = p_account
    order by g.game_start desc
    limit 1
  ) latest on true
$$;
