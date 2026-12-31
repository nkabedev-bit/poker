-- Roulette pity guarantee and novice discount boost:
-- 1. If a player has 5+ predictions ('joke') since their last real win (anything
--    other than 'joke' or 'repeat'), the next spin guarantees an eligible real
--    prize (never 'joke' and never 'repeat'), respecting stock caps and active
--    plate status.
-- 2. Players with fewer than 5 recorded tournaments receive an elevated chance
--    for the 50% entry discount (12% instead of 4%, shifted from 'joke').

create or replace function public.lucky_wheel_player_games(p_account uuid)
returns integer language sql stable set search_path = ''
as $$
  with player as (
    select id, telegram_id, nullif(nickname_key, '') as nickname_key
    from public.client_bot_users
    where id = p_account
  ), matched_starts as (
    select r.started_at
    from player p
    join public.tournament_results r on r.battle_pass_account_id = p.id
    union
    select r.started_at
    from player p
    join public.tournament_results r on r.telegram_id = p.telegram_id
    where p.telegram_id is not null
      and r.battle_pass_account_id is null
    union
    select r.started_at
    from player p
    join public.tournament_results r on r.player_key = p.nickname_key
    where p.nickname_key is not null
      and r.battle_pass_account_id is null
      and r.telegram_id is null
      and not exists (
        select 1 from public.client_bot_users other
        where other.nickname_key = p.nickname_key and other.id <> p.id
      )
    union
    select r.started_at
    from player p
    join public.nickname_changes nc on nc.user_id = p.id
    join public.tournament_results r on r.player_key = nc.old_key
    where nc.old_key is not null and nc.old_key <> ''
      and r.battle_pass_account_id is null
      and r.telegram_id is null
      and not exists (
        select 1 from public.nickname_changes other_nc
        where other_nc.old_key = nc.old_key and other_nc.user_id <> p.id
      )
  )
  select count(*)::integer from matched_starts
$$;

create or replace function public.lucky_wheel_prize_weights(p_novice boolean)
returns table (
  sort_order integer,
  upper_bound integer,
  weight integer,
  prize text,
  monthly_cap integer
)
language sql immutable set search_path = ''
as $$
  with base as (
    select
      row_number() over (order by r.upper_bound)::integer as sort_order,
      (r.upper_bound - lag(r.upper_bound, 1, 0) over (order by r.upper_bound))::integer as base_weight,
      r.prize,
      r.monthly_cap
    from public.lucky_wheel_prize_rules() r
  ), adjusted as (
    select
      b.sort_order,
      case
        when p_novice and b.prize = 'discount' then b.base_weight + 800
        when p_novice and b.prize = 'joke' then b.base_weight - 800
        else b.base_weight
      end as weight,
      b.prize,
      b.monthly_cap
    from base b
  )
  select
    a.sort_order,
    sum(a.weight) over (order by a.sort_order)::integer as upper_bound,
    a.weight,
    a.prize,
    a.monthly_cap
  from adjusted a
  order by a.sort_order
$$;

create or replace function public.lucky_wheel_prediction_streak(p_account uuid)
returns integer language sql stable set search_path = ''
as $$
  with last_win as (
    select created_at, id
    from public.lucky_wheel_draws
    where account_id = p_account
      and prize not in ('joke', 'repeat')
    order by created_at desc, id desc
    limit 1
  )
  select count(*)::integer
  from public.lucky_wheel_draws d
  where d.account_id = p_account
    and d.prize = 'joke'
    and (
      not exists (select 1 from last_win)
      or (d.created_at, d.id) > (select created_at, id from last_win)
    )
$$;

create or replace function public.spin_lucky_wheel(p_account uuid, p_request uuid, p_roll integer)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  drawn_at timestamptz;
  selected_prize text;
  player_name_at_draw text;
  monthly_cap integer;
  is_novice boolean;
  prediction_streak integer;
  prize_lock text;
begin
  if p_roll is null or p_roll < 0 or p_roll >= 10000 or p_request is null then
    raise exception 'Invalid wheel draw';
  end if;

  select display_name into player_name_at_draw from public.client_bot_users where id = p_account for update;
  if not found then return jsonb_build_object('error', 'account'); end if;

  select prize into selected_prize from public.lucky_wheel_draws
  where account_id = p_account and request_id = p_request;
  if found then
    return jsonb_build_object('prize', selected_prize, 'spins', public.lucky_wheel_balance(p_account));
  end if;

  drawn_at := clock_timestamp();
  if drawn_at < public.battle_pass_launch() then return jsonb_build_object('error', 'closed'); end if;
  if public.lucky_wheel_balance(p_account) = 0 then return jsonb_build_object('error', 'no_spins'); end if;

  -- Consume once under the account lock. A guaranteed pass counts towards
  -- stock, even if other draws have exhausted it before this spin.
  delete from public.lucky_wheel_pending_passes where account_id = p_account;
  if found then
    selected_prize := 'pass';
    perform pg_advisory_xact_lock(hashtext('lucky-wheel-prize'), hashtext(selected_prize));
    drawn_at := clock_timestamp();
  elsif exists (select 1 from public.lucky_wheel_pending_predictions where account_id = p_account) then
    delete from public.lucky_wheel_pending_predictions
    where account_id = p_account and position = (
      select min(position) from public.lucky_wheel_pending_predictions where account_id = p_account
    );
    selected_prize := 'joke';
  else
    is_novice := public.lucky_wheel_player_games(p_account) < 5;
    prediction_streak := public.lucky_wheel_prediction_streak(p_account);

    if prediction_streak >= 5 then
      -- Lock capped prizes in fixed order before reading stock to avoid
      -- deadlocks while guaranteeing an atomic, cap-safe pity selection.
      for prize_lock in
        select r.prize from public.lucky_wheel_prize_rules() r
        where r.monthly_cap is not null
        order by r.prize
      loop
        perform pg_advisory_xact_lock(hashtext('lucky-wheel-prize'), hashtext(prize_lock));
      end loop;
      drawn_at := clock_timestamp();

      with stock as (
        select s.prize, s.available_now
        from public.lucky_wheel_prize_stock((drawn_at at time zone 'Europe/Moscow')::date, drawn_at) s
      ), eligible as (
        select w.sort_order, w.weight, w.prize
        from public.lucky_wheel_prize_weights(is_novice) w
        left join stock s on s.prize = w.prize
        where w.prize not in ('joke', 'repeat')
          and (w.monthly_cap is null or coalesce(s.available_now, 0) > 0)
          and (
            w.prize <> 'plate'
            or not exists (
              select 1 from public.lucky_wheel_plate_expirations(array[p_account], drawn_at)
            )
          )
      ), weighted as (
        select
          e.sort_order,
          e.prize,
          sum(e.weight) over (order by e.sort_order)::integer as cum_weight,
          sum(e.weight) over ()::integer as total_weight
        from eligible e
      )
      select w.prize into selected_prize
      from weighted w
      where (p_roll * w.total_weight) / 10000 < w.cum_weight
      order by w.sort_order
      limit 1;
    else
      select p.prize, p.monthly_cap into selected_prize, monthly_cap
      from public.lucky_wheel_prize_weights(is_novice) p
      where p_roll < p.upper_bound
      order by p.upper_bound
      limit 1;

      if monthly_cap is not null then
        perform pg_advisory_xact_lock(hashtext('lucky-wheel-prize'), hashtext(selected_prize));
        drawn_at := clock_timestamp();
        if not exists (
          select 1 from public.lucky_wheel_prize_stock((drawn_at at time zone 'Europe/Moscow')::date, drawn_at) s
          where s.prize = selected_prize and s.available_now > 0
        ) then
          selected_prize := 'joke';
        end if;
      elsif selected_prize = 'plate' and exists (
        select 1 from public.lucky_wheel_plate_expirations(array[p_account], drawn_at)
      ) then
        selected_prize := 'joke';
      elsif selected_prize = 'repeat' and (
        select count(*) from (
          select prize from public.lucky_wheel_draws
          where account_id = p_account order by created_at desc, id desc limit 2
        ) recent where prize = 'repeat'
      ) >= 2 then
        selected_prize := 'joke';
      end if;
    end if;
  end if;

  insert into public.lucky_wheel_draws (account_id, player_name, request_id, prize, created_at)
  values (p_account, player_name_at_draw, p_request, selected_prize, drawn_at);
  if selected_prize = 'pass' then
    update public.client_bot_users set free_entries = free_entries + 1 where id = p_account;
  end if;

  return jsonb_build_object('prize', selected_prize, 'spins', public.lucky_wheel_balance(p_account));
end;
$$;

revoke execute on function
  public.lucky_wheel_player_games(uuid),
  public.lucky_wheel_prize_weights(boolean),
  public.lucky_wheel_prediction_streak(uuid)
  from public, anon, authenticated;
grant execute on function
  public.lucky_wheel_player_games(uuid),
  public.lucky_wheel_prize_weights(boolean),
  public.lucky_wheel_prediction_streak(uuid)
  to service_role;
