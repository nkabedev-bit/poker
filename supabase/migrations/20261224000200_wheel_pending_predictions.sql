create table public.lucky_wheel_pending_predictions (
  account_id uuid references public.client_bot_users(id) on delete cascade,
  position smallint check (position in (1, 2)),
  primary key (account_id, position)
);
alter table public.lucky_wheel_pending_predictions enable row level security;
revoke all on public.lucky_wheel_pending_predictions from public, anon, authenticated, service_role;
grant select, delete on public.lucky_wheel_pending_predictions to service_role;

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
  elsif monthly_cap is not null then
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
