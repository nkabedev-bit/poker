-- The same inventory snapshot is used by a draw and by the admin reports.
-- A calendar month can start inside a wheel week, so weekly wins are counted
-- across the boundary even when they were charged to the previous month.
create function public.lucky_wheel_prize_stock(p_month date, p_at timestamptz)
returns table (
  prize text, monthly_cap integer, won integer, released integer, live boolean,
  weekly_cap integer, won_this_week integer, available_now integer
)
language sql stable set search_path = ''
as $$
  with month as (
    select date_trunc('month', p_month::timestamp) as start_at
  ), bounds as (
    select start_at at time zone 'Europe/Moscow' as start_at,
      (start_at + interval '1 month') at time zone 'Europe/Moscow' as end_at,
      public.battle_pass_week(p_at) as week_start
    from month
  ), month_wins as (
    select d.prize, count(*)::integer as won
    from public.lucky_wheel_draws d cross join bounds b
    where d.created_at >= b.start_at and d.created_at < b.end_at and d.created_at <= p_at
    group by d.prize
  ), week_wins as (
    select d.prize, count(*)::integer as won
    from public.lucky_wheel_draws d cross join bounds b
    where p_at >= b.start_at and p_at < b.end_at
      and d.created_at >= b.week_start and d.created_at <= p_at
    group by d.prize
  ), inventory as (
    select r.prize, r.upper_bound, r.monthly_cap, coalesce(m.won, 0) as won,
      caps.weekly_cap, coalesce(w.won, 0) as weekly_won,
      p_at >= b.start_at and p_at < b.end_at and p_at >= public.battle_pass_launch() as live
    from public.lucky_wheel_prize_rules() r
    join (values ('pass', 3), ('discount', 4), ('socks', 3), ('deck', 3), ('shirt', 1), ('hoodie', 1))
      as caps(prize, weekly_cap) on caps.prize = r.prize
    cross join bounds b
    left join month_wins m on m.prize = r.prize
    left join week_wins w on w.prize = r.prize
  ), availability as (
    select i.*, case when i.live then
      greatest(0, least(i.monthly_cap - i.won, i.weekly_cap - i.weekly_won))
    end as available
    from inventory i
  )
  select a.prize, a.monthly_cap, a.won, a.won + coalesce(a.available, 0), a.live,
    a.weekly_cap, case when a.live then a.weekly_won end, a.available
  from availability a order by a.upper_bound
$$;

-- Keep the existing fields working while the server switches app versions.
drop function public.analytics_lucky_wheel_stock_range(date, date);
drop function public.analytics_lucky_wheel_stock(date);

create function public.analytics_lucky_wheel_stock(p_month date)
returns table (
  prize text, monthly_cap integer, won integer, released integer, live boolean,
  weekly_cap integer, won_this_week integer, available_now integer
)
language sql stable set search_path = ''
as $$
  select * from public.lucky_wheel_prize_stock(p_month, now())
$$;

create function public.analytics_lucky_wheel_stock_range(p_from date, p_to date)
returns table (
  month_start date, prize text, monthly_cap integer, won integer, released integer, live boolean,
  weekly_cap integer, won_this_week integer, available_now integer
)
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

create or replace function public.spin_lucky_wheel(p_account uuid, p_request uuid, p_roll integer)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  drawn_at timestamptz;
  selected_prize text;
  player_name_at_draw text;
  monthly_cap integer;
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

  select p.prize, p.monthly_cap into selected_prize, monthly_cap
  from public.lucky_wheel_prize_rules() p where p_roll < p.upper_bound order by p.upper_bound limit 1;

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
      where account_id = p_account order by created_at desc limit 2
    ) recent where prize = 'repeat'
  ) >= 2 then
    selected_prize := 'joke';
  end if;

  insert into public.lucky_wheel_draws (account_id, player_name, request_id, prize, created_at)
  values (p_account, player_name_at_draw, p_request, selected_prize, drawn_at);
  if selected_prize = 'pass' then
    update public.client_bot_users set free_entries = free_entries + 1 where id = p_account;
  end if;

  return jsonb_build_object('prize', selected_prize, 'spins', public.lucky_wheel_balance(p_account));
end;
$$;

revoke execute on function public.lucky_wheel_prize_stock(date, timestamptz),
  public.analytics_lucky_wheel_stock(date), public.analytics_lucky_wheel_stock_range(date, date)
  from public, anon, authenticated;
grant execute on function public.lucky_wheel_prize_stock(date, timestamptz),
  public.analytics_lucky_wheel_stock(date), public.analytics_lucky_wheel_stock_range(date, date)
  to service_role;
