create table public.lucky_wheel_games (
  id bigint generated always as identity primary key,
  tournament_id uuid not null,
  started_at timestamptz not null,
  ended_at timestamptz
);
create unique index lucky_wheel_open_game_idx on public.lucky_wheel_games (tournament_id) where ended_at is null;

create table public.lucky_wheel_play_intervals (
  id bigint generated always as identity primary key,
  game_id bigint not null references public.lucky_wheel_games(id) on delete cascade,
  player_id text not null,
  account_id uuid not null references public.client_bot_users(id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz
);
create unique index lucky_wheel_open_play_interval_idx on public.lucky_wheel_play_intervals (game_id, player_id) where ended_at is null;
create index lucky_wheel_play_intervals_by_game_idx on public.lucky_wheel_play_intervals (game_id);
create index lucky_wheel_play_intervals_by_account_idx on public.lucky_wheel_play_intervals (account_id, started_at);

create table public.lucky_wheel_game_time_awards (
  account_id uuid not null references public.client_bot_users(id) on delete cascade,
  week_start timestamptz not null,
  primary key (account_id, week_start)
);

alter table public.lucky_wheel_games enable row level security;
alter table public.lucky_wheel_play_intervals enable row level security;
alter table public.lucky_wheel_game_time_awards enable row level security;
revoke all on public.lucky_wheel_games, public.lucky_wheel_play_intervals, public.lucky_wheel_game_time_awards
  from public, anon, authenticated;
grant select on public.lucky_wheel_games, public.lucky_wheel_play_intervals, public.lucky_wheel_game_time_awards to service_role;

-- A re-entry may create another interval in the same game. Round their sum once
-- per tournament and week. The two sides of Monday noon belong to separate weeks.
create function public.lucky_wheel_game_minutes(p_account uuid, p_week timestamptz, p_confirmed boolean)
returns integer language sql stable set search_path = ''
as $$
  with clipped as (
    select i.game_id,
      greatest(i.started_at, p_week, public.battle_pass_launch()) as began,
      least(coalesce(i.ended_at, statement_timestamp()), p_week + interval '168 hours') as ended
    from public.lucky_wheel_play_intervals i
    join public.lucky_wheel_games g on g.id = i.game_id
    where i.account_id = p_account
      and i.started_at < p_week + interval '168 hours'
      and (i.ended_at is null or i.ended_at > greatest(p_week, public.battle_pass_launch()))
      and (not p_confirmed or g.ended_at is not null)
  ), minutes as (
    select ceil(sum(extract(epoch from ended - began)) / 60) as amount
    from clipped where ended > began group by game_id
  )
  select coalesce(sum(amount), 0)::integer from minutes
$$;

create function public.sync_lucky_wheel_game(p_tournament uuid)
returns void language plpgsql volatile set search_path = ''
as $$
declare
  game public.lucky_wheel_games%rowtype;
  timer public.timer_state%rowtype;
  roster jsonb;
  observed_at timestamptz;
  game_finished_at timestamptz;
  play_account uuid;
begin
  perform pg_advisory_xact_lock(hashtext('lucky-wheel-game'), hashtext(p_tournament::text));
  observed_at := clock_timestamp();
  select * into timer from public.timer_state where tournament_id = p_tournament;
  select * into game from public.lucky_wheel_games where tournament_id = p_tournament and lucky_wheel_games.ended_at is null;

  if timer.status is null or timer.status in ('finished', 'not_started') then
    if game.id is null then return; end if;

    game_finished_at := greatest(game.started_at, least(observed_at, coalesce(timer.finished_at, observed_at)));
    update public.lucky_wheel_play_intervals i
      set ended_at = greatest(i.started_at, game_finished_at)
      where i.game_id = game.id and i.ended_at is null;
    update public.lucky_wheel_games g set ended_at = game_finished_at where g.id = game.id;

    -- Two tables can finish concurrently. A player lock lets the second game see
    -- the first one's committed minutes before it tests the shared weekly threshold.
    for play_account in
      select distinct i.account_id from public.lucky_wheel_play_intervals i
      where i.game_id = game.id order by i.account_id
    loop
      perform pg_advisory_xact_lock(hashtext('lucky-wheel-game-time'), hashtext(play_account::text));
      insert into public.lucky_wheel_game_time_awards (account_id, week_start)
      select play_account, week_start
      from generate_series(public.battle_pass_week(game.started_at),
        public.battle_pass_week(game_finished_at), interval '168 hours') as weeks(week_start)
      where public.lucky_wheel_game_minutes(play_account, week_start, true) >= 900
      on conflict do nothing;
    end loop;
    return;
  end if;

  if game.id is null then
    insert into public.lucky_wheel_games (tournament_id, started_at)
    values (p_tournament, observed_at) returning * into game;
  end if;

  select data->'players' into roster from public.tournament_extras where tournament_id = p_tournament;
  if jsonb_typeof(roster) is distinct from 'array' then roster := '[]'::jsonb; end if;

  -- A table change may momentarily remove a chair. The interval stays open while
  -- the player is still active, and ends when the roster records their exit.
  update public.lucky_wheel_play_intervals i set ended_at = observed_at
  where i.game_id = game.id and i.ended_at is null and not exists (
    select 1 from jsonb_array_elements(roster) as players(player)
    where player->>'id' = i.player_id and player->>'status' = 'active'
  );

  insert into public.lucky_wheel_play_intervals (game_id, player_id, account_id, started_at)
  select game.id, player->>'id', account.id, observed_at
  from jsonb_array_elements(roster) as players(player)
  join public.client_bot_users account on account.id::text = player->>'accountId'
    or (nullif(player->>'accountId', '') is null and account.telegram_id::text = player->>'telegramId')
  where player->>'status' = 'active'
    and player->>'id' is not null and player->>'seat' ~ '^[1-9][0-9]*$' and player->>'table' ~ '^[1-9][0-9]*$'
  on conflict (game_id, player_id) where ended_at is null do nothing;
end;
$$;

create function public.sync_lucky_wheel_game_on_write()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform public.sync_lucky_wheel_game(new.tournament_id);
  return new;
end;
$$;

create trigger lucky_wheel_track_timer after insert or update of status on public.timer_state
for each row execute function public.sync_lucky_wheel_game_on_write();

create trigger lucky_wheel_track_roster after insert or update of data on public.tournament_extras
for each row execute function public.sync_lucky_wheel_game_on_write();

-- An evening already in progress is timed from installation. Older standings
-- have no individual seating timestamps, so they cannot supply this history.
select public.sync_lucky_wheel_game(tournament_id)
from public.timer_state where status in ('running', 'paused', 'break');

alter table public.client_bot_users drop constraint if exists client_bot_users_plate_form_known;
alter table public.client_bot_users add constraint client_bot_users_plate_form_known check (plate_form in (
  'button', 'bluff', 'flop', 'all_in', 'chip_leader', 'straight', 'satellite', 'quads', 'gatsby',
  'jackpot', 'nuts', 'triumph', 'royal_flush', 'apc', 'apc_second',
  'championship', 'championship_finalist', 'championship_captain', 'ludoplate'
));

create index lucky_wheel_plate_draws_idx on public.lucky_wheel_draws (account_id, created_at desc) where prize = 'plate';

create function public.lucky_wheel_plate_expirations(p_accounts uuid[], p_at timestamptz default now())
returns table (account_id uuid, expires_at timestamptz) language sql stable set search_path = ''
as $$
  select d.account_id, (max(d.created_at) at time zone 'Europe/Moscow' + interval '1 month') at time zone 'Europe/Moscow'
  from public.lucky_wheel_draws d
  where d.prize = 'plate' and d.account_id = any(p_accounts)
  group by d.account_id
  having (max(d.created_at) at time zone 'Europe/Moscow' + interval '1 month') at time zone 'Europe/Moscow' > p_at
$$;

create or replace function public.lucky_wheel_balance(p_account uuid)
returns integer language sql stable set search_path = ''
as $$
  select greatest(0,
    (select count(*) from public.battle_pass_rewards where account_id = p_account and milestone = 3)
    + (select count(*) from public.lucky_wheel_reviews where account_id = p_account and status = 'approved')
    + (select count(*) from public.lucky_wheel_game_time_awards where account_id = p_account)
    + coalesce((
      select cardinality(earned_ids) / 3 - starting_count / 3
        + least(starting_count / 3, 3 * greatest(0, 1 + floor(extract(epoch from
          public.battle_pass_week(now()) - public.battle_pass_week(public.battle_pass_launch())
        ) / 604800)::integer))
      from public.lucky_wheel_achievements where account_id = p_account
    ), 0)
    - (select count(*) from public.lucky_wheel_draws where account_id = p_account and prize <> 'repeat')
  )::integer
$$;

create or replace function public.read_battle_pass(p_account uuid)
returns jsonb language sql stable set search_path = ''
as $$
  with period as (select public.battle_pass_week(now()) as week)
  select jsonb_build_object(
    'active', now() >= public.battle_pass_launch(),
    'week', period.week,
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
$$;

create or replace function public.spin_lucky_wheel(p_account uuid, p_request uuid, p_roll integer)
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

  select display_name into player_name_at_draw from public.client_bot_users where id = p_account for update;
  if not found then return jsonb_build_object('error', 'account'); end if;

  select prize into won from public.lucky_wheel_draws where account_id = p_account and request_id = p_request;
  if found then
    return jsonb_build_object('prize', won, 'spins', public.lucky_wheel_balance(p_account));
  end if;

  drawn_at := clock_timestamp();
  if drawn_at < public.battle_pass_launch() then return jsonb_build_object('error', 'closed'); end if;
  if public.lucky_wheel_balance(p_account) = 0 then return jsonb_build_object('error', 'no_spins'); end if;

  select p.prize, p.monthly_cap into won, monthly_cap
  from public.lucky_wheel_prize_rules() p where p_roll < p.upper_bound order by p.upper_bound limit 1;

  if monthly_cap is not null then
    perform pg_advisory_xact_lock(hashtext('lucky-wheel-prize'), hashtext(won));
    drawn_at := clock_timestamp();
    month_start := date_trunc('month', drawn_at at time zone 'Europe/Moscow') at time zone 'Europe/Moscow';
    if (select count(*) from public.lucky_wheel_draws where prize = won and created_at >= month_start)
      >= public.lucky_wheel_released(monthly_cap, drawn_at) then
      won := 'joke';
    end if;
  elsif won = 'plate' and exists (
    select 1 from public.lucky_wheel_plate_expirations(array[p_account], drawn_at)
  ) then
    won := 'joke';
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

revoke execute on function public.lucky_wheel_game_minutes(uuid, timestamptz, boolean),
  public.sync_lucky_wheel_game(uuid), public.sync_lucky_wheel_game_on_write(),
  public.lucky_wheel_plate_expirations(uuid[], timestamptz) from public, anon, authenticated;
grant execute on function public.lucky_wheel_game_minutes(uuid, timestamptz, boolean),
  public.lucky_wheel_plate_expirations(uuid[], timestamptz) to service_role;
