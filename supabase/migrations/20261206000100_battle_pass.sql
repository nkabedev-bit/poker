alter table public.tournament_results
  add column battle_pass_account_id uuid references public.client_bot_users(id) on delete set null,
  add column battle_pass_early boolean not null default false;

create index tournament_results_battle_pass_started_idx
  on public.tournament_results (started_at) where source = 'app';

create table public.battle_pass_rewards (
  account_id uuid not null references public.client_bot_users(id) on delete cascade,
  week_start timestamptz not null,
  milestone integer not null check (milestone in (3, 6, 9)),
  season_id uuid references public.seasons(id) on delete set null,
  player_name text not null,
  telegram_id bigint,
  created_at timestamptz not null default now(),
  notification_attempts integer not null default 0,
  notification_after timestamptz not null default now(),
  notified_at timestamptz,
  primary key (account_id, week_start, milestone)
);

create index battle_pass_rating_idx on public.battle_pass_rewards (season_id) where milestone = 6;

alter table public.battle_pass_rewards enable row level security;
revoke all on public.battle_pass_rewards from public, anon, authenticated;
grant select, insert, update on public.battle_pass_rewards to service_role;
grant select (season_id, milestone, telegram_id, player_name) on public.battle_pass_rewards to authenticated;
create policy "staff read battle pass rating bonuses" on public.battle_pass_rewards
  for select to authenticated using (milestone = 6);

create table public.lucky_wheel_draws (
  id uuid primary key default gen_random_uuid(),
  account_id uuid references public.client_bot_users(id) on delete set null,
  player_name text,
  request_id uuid not null,
  prize text not null check (prize in ('pass', 'socks', 'track', 'joke', 'shirt', 'hoodie', 'deck', 'repeat', 'plate', 'discount')),
  created_at timestamptz not null,
  unique (account_id, request_id)
);

create index lucky_wheel_draws_player_idx on public.lucky_wheel_draws (account_id, created_at desc);
create index lucky_wheel_draws_prize_idx on public.lucky_wheel_draws (prize, created_at);
create index lucky_wheel_draws_time_idx on public.lucky_wheel_draws (created_at desc, id);

alter table public.lucky_wheel_draws enable row level security;
revoke all on public.lucky_wheel_draws from public, anon, authenticated;
grant select, insert on public.lucky_wheel_draws to service_role;

create function public.battle_pass_launch()
returns timestamptz language sql immutable set search_path = ''
as $$ select '2026-12-07 12:00:00+03'::timestamptz $$;

create function public.battle_pass_week(p_at timestamptz)
returns timestamptz language sql immutable set search_path = ''
as $$
  select (date_trunc('week', (p_at at time zone 'Europe/Moscow') - interval '12 hours')
    + interval '12 hours') at time zone 'Europe/Moscow'
$$;

create function public.battle_pass_progress(p_week timestamptz)
returns table (account_id uuid, player_name text, telegram_id bigint, tasks text[])
language sql stable set search_path = ''
as $$
  with games as (
    select coalesce(r.battle_pass_account_id, c.id) as account_id,
      r.started_at, r.knockouts, r.place, r.battle_pass_early
    from public.tournament_results r
    left join public.client_bot_users c on c.telegram_id = r.telegram_id
    where r.source = 'app'
      and r.started_at >= greatest(p_week, public.battle_pass_launch())
      and r.started_at < p_week + interval '168 hours'
  ), progress as (
    select games.account_id, count(distinct started_at) as games,
      sum(greatest(knockouts, 0)) as knockouts, min(place) as best_place,
      bool_or(battle_pass_early) as early
    from games
    where games.account_id is not null
    group by games.account_id
  )
  select u.id, coalesce(nullif(u.display_name, ''), 'Без имени'), u.telegram_id,
    array_remove(array[
      case when p.knockouts >= 3 then 'knockouts-3' end,
      case when p.knockouts >= 6 then 'knockouts-6' end,
      case when p.knockouts >= 9 then 'knockouts-9' end,
      case when p.games >= 2 then 'visits-2' end,
      case when p.games >= 4 then 'visits-4' end,
      case when p.best_place <= 20 then 'top-20' end,
      case when p.best_place <= 10 then 'top-10' end,
      case when p.best_place <= 3 then 'top-3' end,
      case when p.early then 'early' end
    ], null)
  from progress p join public.client_bot_users u on u.id = p.account_id
$$;

create function public.award_battle_pass_rewards()
returns void language plpgsql set search_path = ''
as $$
declare
  current_week timestamptz := public.battle_pass_week(now());
  open_season uuid;
begin
  if now() < public.battle_pass_launch() then return; end if;

  -- Serialize the award job, so a cron retry cannot send or grant the same reward twice.
  perform pg_advisory_xact_lock(hashtext('battle-pass-rewards'), 0);
  select id into open_season from public.seasons where status = 'open' and not parallel for share;

  with awarded as (
    insert into public.battle_pass_rewards (account_id, week_start, milestone, season_id, player_name, telegram_id)
    select p.account_id, weeks.week_start, targets.milestone,
      case when targets.milestone = 6 then open_season end, p.player_name, p.telegram_id
    from (values (current_week), (current_week - interval '168 hours')) as weeks(week_start)
    cross join lateral public.battle_pass_progress(weeks.week_start) p
    cross join (values (3), (6), (9)) as targets(milestone)
    where cardinality(p.tasks) >= targets.milestone
      and (targets.milestone <> 6 or open_season is not null)
    on conflict do nothing
    returning account_id, milestone
  ), passes as (
    select account_id, 2 * count(*)::integer as amount
    from awarded where milestone = 9 group by account_id
  )
  update public.client_bot_users u
  set free_entries = u.free_entries + p.amount
  from passes p where u.id = p.account_id;
end;
$$;

create function public.claim_battle_pass_notifications()
returns table (account_id uuid, week_start timestamptz, milestone integer, attempts integer)
language sql volatile set search_path = ''
as $$
  with pending as (
    select r.account_id, r.week_start, r.milestone
    from public.battle_pass_rewards r
    join public.client_bot_users u on u.id = r.account_id
    where r.notified_at is null and r.notification_after <= now()
      and r.notification_attempts < 3 and u.chat_id is not null
    order by r.week_start, r.created_at, r.account_id, r.milestone
    limit 30
    for update of r skip locked
  ), leased as (
    update public.battle_pass_rewards r
    set notification_after = now() + interval '5 minutes',
      notification_attempts = r.notification_attempts + 1
    from pending p
    where (r.account_id, r.week_start, r.milestone) = (p.account_id, p.week_start, p.milestone)
    returning r.account_id, r.week_start, r.milestone, r.notification_attempts
  )
  select * from leased order by week_start, account_id, milestone
$$;

create function public.lucky_wheel_balance(p_account uuid)
returns integer language sql stable set search_path = ''
as $$
  select greatest(0,
    (select count(*) from public.battle_pass_rewards where account_id = p_account and milestone = 3)
    - (select count(*) from public.lucky_wheel_draws where account_id = p_account and prize <> 'repeat')
  )::integer
$$;

create function public.read_battle_pass(p_account uuid)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'active', now() >= public.battle_pass_launch(),
    'week', public.battle_pass_week(now()),
    'completed', coalesce((
      select to_jsonb(p.tasks) from public.battle_pass_progress(public.battle_pass_week(now())) p
      where p.account_id = p_account
    ), '[]'::jsonb),
    'rewards', coalesce((
      select jsonb_agg(r.milestone order by r.milestone) from public.battle_pass_rewards r
      where r.account_id = p_account and r.week_start = public.battle_pass_week(now())
    ), '[]'::jsonb),
    'spins', public.lucky_wheel_balance(p_account),
    'lastPrize', (select prize from public.lucky_wheel_draws where account_id = p_account
      order by created_at desc limit 1)
  )
$$;

-- Unlock each prize lot in evenly spaced portions of the club's calendar month.
-- On opening month the timing starts at launch. An unavailable sector yields a prediction.
create function public.lucky_wheel_released(p_cap integer, p_at timestamptz)
returns integer language sql immutable set search_path = ''
as $$
  with month as (
    select date_trunc('month', p_at at time zone 'Europe/Moscow') as start_at
  ), bounds as (
    select greatest(public.battle_pass_launch(), start_at at time zone 'Europe/Moscow') as start_at,
      (start_at + interval '1 month') at time zone 'Europe/Moscow' as end_at
    from month
  )
  select case when p_at < start_at then 0 else least(p_cap, greatest(1, ceil(
    p_cap * extract(epoch from p_at - start_at) / extract(epoch from end_at - start_at)
  )::integer)) end
  from bounds
$$;

create function public.lucky_wheel_prize_rules()
returns table (upper_bound integer, prize text, monthly_cap integer)
language sql immutable set search_path = ''
as $$
  values
    (300, 'pass', 10), (700, 'discount', 15), (1000, 'socks', 12),
    (1250, 'deck', 10), (1330, 'shirt', 3), (1380, 'hoodie', 2),
    (2080, 'track', null), (2380, 'plate', null), (3180, 'repeat', null), (10000, 'joke', null)
$$;

create function public.spin_lucky_wheel(p_account uuid, p_request uuid, p_roll integer)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  drawn_at timestamptz;
  month_start timestamptz;
  won text;
  player_name_at_draw text;
  monthly_cap integer;
begin
  if p_roll is null or p_roll < 0 or p_roll >= 10000 or p_request is null then
    raise exception 'Invalid wheel draw';
  end if;

  -- A player has one balance across devices. A lost HTTP response can retry the same draw.
  select display_name into player_name_at_draw from public.client_bot_users where id = p_account for update;
  if not found then return jsonb_build_object('error', 'account'); end if;

  select prize into won from public.lucky_wheel_draws
  where account_id = p_account and request_id = p_request;
  if found then
    return jsonb_build_object('prize', won, 'spins', public.lucky_wheel_balance(p_account));
  end if;

  drawn_at := clock_timestamp();
  if drawn_at < public.battle_pass_launch() then return jsonb_build_object('error', 'closed'); end if;
  if public.lucky_wheel_balance(p_account) = 0 then return jsonb_build_object('error', 'no_spins'); end if;

  select p.prize, p.monthly_cap into won, monthly_cap
  from public.lucky_wheel_prize_rules() p
  where p_roll < p.upper_bound order by p.upper_bound limit 1;

  if monthly_cap is not null then
    perform pg_advisory_xact_lock(hashtext('lucky-wheel-prize'), hashtext(won));
    drawn_at := clock_timestamp();
    month_start := date_trunc('month', drawn_at at time zone 'Europe/Moscow') at time zone 'Europe/Moscow';
    if (select count(*) from public.lucky_wheel_draws where prize = won and created_at >= month_start)
      >= public.lucky_wheel_released(monthly_cap, drawn_at) then
      won := 'joke';
    end if;
  elsif won = 'repeat' and (
    select count(*) from (
      select prize from public.lucky_wheel_draws
      where account_id = p_account order by created_at desc limit 2
    ) recent where prize = 'repeat'
  ) >= 2 then
    won := 'joke';
  end if;

  insert into public.lucky_wheel_draws (account_id, player_name, request_id, prize, created_at)
  values (p_account, player_name_at_draw, p_request, won, drawn_at);
  if won = 'pass' then
    update public.client_bot_users set free_entries = free_entries + 1 where id = p_account;
  end if;

  return jsonb_build_object('prize', won, 'spins', public.lucky_wheel_balance(p_account));
end;
$$;

revoke execute on function public.battle_pass_launch(), public.battle_pass_week(timestamptz),
  public.battle_pass_progress(timestamptz), public.award_battle_pass_rewards(),
  public.claim_battle_pass_notifications(), public.lucky_wheel_balance(uuid),
  public.read_battle_pass(uuid), public.lucky_wheel_released(integer, timestamptz),
  public.lucky_wheel_prize_rules(), public.spin_lucky_wheel(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.battle_pass_launch(), public.battle_pass_week(timestamptz),
  public.battle_pass_progress(timestamptz), public.award_battle_pass_rewards(),
  public.claim_battle_pass_notifications(), public.lucky_wheel_balance(uuid),
  public.read_battle_pass(uuid), public.lucky_wheel_released(integer, timestamptz),
  public.lucky_wheel_prize_rules(), public.spin_lucky_wheel(uuid, uuid, integer) to service_role;
