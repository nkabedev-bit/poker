create table public.lucky_wheel_attendance_awards (
  account_id uuid not null references public.client_bot_users(id) on delete cascade,
  player_account_id uuid not null,
  result_id uuid not null,
  played_at timestamptz not null,
  reason text not null,
  primary key (reason, player_account_id, played_at),
  unique (reason, result_id),
  check ((reason = 'referral' and account_id <> player_account_id)
    or (reason = 'return' and account_id = player_account_id))
);

create unique index lucky_wheel_first_referral_award_idx
  on public.lucky_wheel_attendance_awards (player_account_id) where reason = 'referral';
create index lucky_wheel_attendance_awards_account_idx
  on public.lucky_wheel_attendance_awards (account_id);
create index tournament_results_wheel_account_history_idx
  on public.tournament_results (battle_pass_account_id, started_at desc) where battle_pass_account_id is not null;

alter table public.lucky_wheel_attendance_awards enable row level security;
revoke all on public.lucky_wheel_attendance_awards from public, anon, authenticated;
grant select on public.lucky_wheel_attendance_awards to service_role;

create function public.award_lucky_wheel_attendance_spins(p_results uuid[])
returns void language sql volatile set search_path = ''
as $$
  with tracked_games as (
    select player.id, player.telegram_id, player.nickname_key, player.referred_by_user_id, r.started_at, r.id as result_id
    from public.tournament_results r
    join public.client_bot_users player on player.id = r.battle_pass_account_id
      or (r.battle_pass_account_id is null and player.telegram_id = r.telegram_id)
    where r.id = any(p_results) and r.source = 'app'
      and r.started_at >= public.battle_pass_launch() and r.started_at <= now()
  ), players_with_history as (
    select g.*, previous_game.started_at as previous_started_at
    from tracked_games g
    cross join lateral (
      select max(history.started_at) as started_at
      from public.tournament_results history
      where history.started_at < g.started_at and (
        history.battle_pass_account_id = g.id
        or (history.battle_pass_account_id is null and history.telegram_id = g.telegram_id)
        or (history.battle_pass_account_id is null and history.telegram_id is null
          and history.player_key = nullif(g.nickname_key, '')
          and not exists (
            select 1 from public.client_bot_users other
            where other.nickname_key = g.nickname_key and other.id <> g.id
          ))
      )
    ) previous_game
  )
  insert into public.lucky_wheel_attendance_awards (account_id, player_account_id, result_id, played_at, reason)
  select referred_by_user_id, id, result_id, started_at, 'referral'
  from players_with_history where previous_started_at is null and referred_by_user_id is not null
  union all
  select id, id, result_id, started_at, 'return'
  from players_with_history where previous_started_at <= started_at - interval '504 hours'
  on conflict do nothing
$$;

-- Only published tournament results can create a reward. Tournament imports
-- supply the history used to tell a first visit or a long break from a repeat.
create function public.credit_wheel_attendance_on_write()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  saved_ids uuid[];
begin
  select array_agg(id) into saved_ids
  from saved_results where source = 'app' and started_at >= public.battle_pass_launch();
  if saved_ids is not null then
    perform public.award_lucky_wheel_attendance_spins(saved_ids);
  end if;
  return null;
end;
$$;

create trigger lucky_wheel_attendance_on_insert after insert on public.tournament_results
referencing new table as saved_results for each statement execute function public.credit_wheel_attendance_on_write();

create trigger lucky_wheel_attendance_on_update after update on public.tournament_results
referencing new table as saved_results for each statement execute function public.credit_wheel_attendance_on_write();

-- Cover games played after the wheel opened and before these sources were added.
select public.award_lucky_wheel_attendance_spins(array(
  select id from public.tournament_results where source = 'app' and started_at >= public.battle_pass_launch()
));

create or replace function public.lucky_wheel_balance(p_account uuid)
returns integer language sql stable set search_path = ''
as $$
  select greatest(0,
    (select count(*) from public.battle_pass_rewards where account_id = p_account and milestone = 3)
    + (select count(*) from public.lucky_wheel_reviews where account_id = p_account and status = 'approved')
    + (select count(*) from public.lucky_wheel_game_time_awards where account_id = p_account)
    + (select count(*) from public.lucky_wheel_attendance_awards where account_id = p_account)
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

revoke execute on function public.award_lucky_wheel_attendance_spins(uuid[]),
  public.credit_wheel_attendance_on_write() from public, anon, authenticated;
