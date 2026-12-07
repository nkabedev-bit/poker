-- Each tournament's contribution and the running weekly result. Read the
-- first week in full so narrowing a report to one day does not reset progress.
create function public.analytics_battle_pass_player_games(p_from timestamptz, p_to timestamptz)
returns table (
  account_id uuid, player_name text, week_start timestamptz, game_start timestamptz, game_title text,
  game_knockouts numeric, game_place integer, game_early boolean,
  week_knockouts numeric, week_place integer, week_early boolean, games_played integer
)
language sql stable set search_path = ''
as $$
  with results as (
    select coalesce(r.battle_pass_account_id, c.id) as account_id,
      r.started_at, r.title, r.knockouts, r.place, r.battle_pass_early
    from public.tournament_results r
    left join public.client_bot_users c on c.telegram_id = r.telegram_id
    where r.source = 'app'
      and r.started_at >= greatest(public.battle_pass_week(p_from), public.battle_pass_launch())
      and r.started_at < p_to
  ), games as (
    select r.account_id, r.started_at, public.battle_pass_week(r.started_at) as week_start,
      coalesce(max(nullif(btrim(r.title), '')), 'Турнир') as game_title,
      sum(greatest(r.knockouts, 0)) as knockouts, min(r.place) as place,
      bool_or(r.battle_pass_early) as early
    from results r where r.account_id is not null
    group by r.account_id, r.started_at
  ), progress as (
    select g.*,
      sum(g.knockouts) over week_by_game as week_knockouts,
      count(*) over week_by_game as week_games,
      min(g.place) over week_by_game as week_place,
      bool_or(g.early) over week_by_game as week_early
    from games g
    window week_by_game as (
      partition by g.account_id, g.week_start order by g.started_at rows unbounded preceding
    )
  )
  select p.account_id, coalesce(nullif(u.display_name, ''), 'Без имени'),
    p.week_start, p.started_at, p.game_title, p.knockouts, p.place, p.early,
    p.week_knockouts, p.week_place, p.week_early, p.week_games::integer
  from progress p join public.client_bot_users u on u.id = p.account_id
$$;

create function public.analytics_battle_pass_task_progress(p_from timestamptz, p_to timestamptz, p_task text)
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
  cross join lateral (values
    ('knockouts-3', 'knockouts', 3, p.game_knockouts, p.week_knockouts),
    ('knockouts-6', 'knockouts', 6, p.game_knockouts, p.week_knockouts),
    ('knockouts-9', 'knockouts', 9, p.game_knockouts, p.week_knockouts),
    ('visits-2', 'visits', 2, 1::numeric, p.games_played::numeric),
    ('visits-4', 'visits', 4, 1::numeric, p.games_played::numeric),
    ('top-20', 'place', 20, p.game_place::numeric, p.week_place::numeric),
    ('top-10', 'place', 10, p.game_place::numeric, p.week_place::numeric),
    ('top-3', 'place', 3, p.game_place::numeric, p.week_place::numeric),
    ('early', 'early', 1, p.game_early::integer::numeric, p.week_early::integer::numeric)
  ) t(task_id, metric, target, game_value, result_value)
  where p_task is null or t.task_id = p_task
$$;

-- A completion belongs to the first tournament that crossed the threshold.
create function public.analytics_battle_pass_tasks(p_from timestamptz, p_to timestamptz)
returns table (
  account_id uuid, player_name text, week_start timestamptz, game_start timestamptz,
  game_title text, task_id text, result_value numeric
)
language sql stable set search_path = ''
as $$
  select f.account_id, f.player_name, f.week_start, f.game_start, f.game_title,
    f.task_id, case when f.metric = 'early' then null else f.result_value end
  from (
    select distinct on (p.account_id, p.week_start, p.task_id) p.*
    from public.analytics_battle_pass_task_progress(p_from, p_to, null) p
    where p.completed
    order by p.account_id, p.week_start, p.task_id, p.game_start
  ) f
  where f.game_start >= p_from
$$;

-- The report and the player-facing rewards use the same qualifying results.
create or replace function public.battle_pass_progress(p_week timestamptz)
returns table (account_id uuid, player_name text, telegram_id bigint, tasks text[])
language sql stable set search_path = ''
as $$
  select t.account_id, t.player_name, u.telegram_id, array_agg(t.task_id order by t.task_id)
  from public.analytics_battle_pass_tasks(p_week, p_week + interval '168 hours') t
  join public.client_bot_users u on u.id = t.account_id
  group by t.account_id, t.player_name, u.telegram_id
$$;

create function public.analytics_battle_pass_games(p_from timestamptz, p_to timestamptz)
returns table (game_start timestamptz, game_title text, players integer)
language sql stable set search_path = ''
as $$
  select r.started_at, coalesce(max(nullif(btrim(r.title), '')), 'Турнир'),
    count(distinct coalesce(
      'account:' || coalesce(r.battle_pass_account_id, c.id)::text,
      'telegram:' || r.telegram_id::text,
      'name:' || lower(btrim(r.player_name))
    ))::integer
  from public.tournament_results r
  left join public.client_bot_users c on c.telegram_id = r.telegram_id
  where r.source = 'app' and r.started_at >= greatest(p_from, public.battle_pass_launch()) and r.started_at < p_to
  group by r.started_at
$$;

create function public.analytics_lucky_wheel_stock(p_month date)
returns table (prize text, monthly_cap integer, won integer, released integer, live boolean)
language sql stable set search_path = ''
as $$
  with month as (
    select date_trunc('month', p_month::timestamp) as start_at
  ), bounds as (
    select start_at at time zone 'Europe/Moscow' as start_at,
      (start_at + interval '1 month') at time zone 'Europe/Moscow' as end_at from month
  ), awards as (
    select d.prize, count(*)::integer as won
    from public.lucky_wheel_draws d cross join bounds b
    where d.created_at >= b.start_at and d.created_at < b.end_at
    group by d.prize
  )
  select r.prize, r.monthly_cap, coalesce(a.won, 0),
    case when now() < b.start_at then 0 else
      public.lucky_wheel_released(r.monthly_cap, least(now(), b.end_at - interval '1 microsecond'))
    end,
    now() >= b.start_at and now() < b.end_at
  from public.lucky_wheel_prize_rules() r
  cross join bounds b left join awards a on a.prize = r.prize
  where r.monthly_cap is not null
  order by r.upper_bound
$$;

create index battle_pass_rewards_created_idx on public.battle_pass_rewards (created_at desc, account_id, milestone);

-- A report can cross calendar months. Each row gives the real club-wide
-- inventory for that month, including wins outside a partial report period.
create function public.analytics_lucky_wheel_stock_range(p_from date, p_to date)
returns table (month_start date, prize text, monthly_cap integer, won integer, released integer, live boolean)
language sql stable set search_path = ''
as $$
  select months.start_at::date, stock.*
  from generate_series(
    date_trunc('month', greatest(p_from, (public.battle_pass_launch() at time zone 'Europe/Moscow')::date)::timestamp),
    date_trunc('month', least(p_to, (now() at time zone 'Europe/Moscow')::date)::timestamp),
    interval '1 month'
  ) as months(start_at)
  cross join lateral public.analytics_lucky_wheel_stock(months.start_at::date) stock
$$;

revoke execute on function public.analytics_battle_pass_tasks(timestamptz, timestamptz),
  public.analytics_battle_pass_player_games(timestamptz, timestamptz),
  public.analytics_battle_pass_task_progress(timestamptz, timestamptz, text),
  public.analytics_battle_pass_games(timestamptz, timestamptz), public.analytics_lucky_wheel_stock(date),
  public.analytics_lucky_wheel_stock_range(date, date)
  from public, anon, authenticated;
grant execute on function public.analytics_battle_pass_tasks(timestamptz, timestamptz),
  public.analytics_battle_pass_player_games(timestamptz, timestamptz),
  public.analytics_battle_pass_task_progress(timestamptz, timestamptz, text),
  public.analytics_battle_pass_games(timestamptz, timestamptz), public.analytics_lucky_wheel_stock(date),
  public.analytics_lucky_wheel_stock_range(date, date)
  to service_role;
