-- Списание и возврат бесплатной проходки прямо при отметке оплаты в кассе.
--
-- Игрок мог записаться обычным платным билетом (или сесть за стол через стойку), хотя на
-- аккаунте у него лежит свободная проходка. В кассе админ выбирает «Списать»: под локами
-- tournament_extras и client_bot_users проверяем, что свободная (не закреплённая за другой
-- будущей игрой) проходка действительно осталась, списываем её и сразу отмечаем вход по
-- проходке (freePass = 'regular', freePassAtPayment = true) вместе с оплатой.
-- Если отметку оплаты снимают обратно — проходка, списанная именно в кассе, возвращается
-- на баланс игрока, а билет снова становится платным.

create or replace function public.record_tournament_player_pass_payment(
  p_tournament_id uuid,
  p_player_id text,
  p_paid boolean,
  p_payment_method text default null,
  p_settling boolean default false,
  p_spend_pass boolean default false,
  p_refund_pass boolean default false,
  p_account_id uuid default null,
  p_event_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  extras_data jsonb;
  roster_path text[];
  players_list jsonb;
  player_index integer;
  updated_player jsonb;
  passes_on_account integer;
  player_gender text;
  passes_promised integer;
  refund_account uuid;
begin
  if p_paid is null then
    raise exception 'Invalid payment state' using errcode = '22023';
  end if;

  if p_payment_method is not null and p_payment_method not in ('transfer', 'card', 'cash') then
    raise exception 'Invalid payment method' using errcode = '22023';
  end if;

  if not p_paid and p_payment_method is not null then
    raise exception 'Invalid payment method' using errcode = '22023';
  end if;

  if coalesce(p_spend_pass, false) and (not p_paid or coalesce(p_refund_pass, false)) then
    raise exception 'Invalid pass operation' using errcode = '22023';
  end if;

  if coalesce(p_refund_pass, false) and p_paid then
    raise exception 'Invalid pass operation' using errcode = '22023';
  end if;

  select data into extras_data
  from public.tournament_extras
  where tournament_id = p_tournament_id
  for update;

  if not found then
    raise exception 'Player not found' using errcode = 'P0002';
  end if;

  roster_path := case when coalesce(p_settling, false) then array['settling', 'players'] else array['players'] end;
  players_list := extras_data #> roster_path;

  select (entry.position - 1)::integer, entry.player
  into player_index, updated_player
  from jsonb_array_elements(coalesce(players_list, '[]'::jsonb))
    with ordinality as entry(player, position)
  where entry.player->>'id' = p_player_id
  limit 1;

  if not found then
    raise exception 'Player not found' using errcode = 'P0002';
  end if;

  if coalesce(p_spend_pass, false) then
    if p_account_id is null then
      raise exception 'No account for free pass' using errcode = 'PT409';
    end if;

    if coalesce(updated_player->>'freePass', '') <> '' then
      raise exception 'Free pass already applied' using errcode = 'PT409';
    end if;

    select free_entries, gender
    into passes_on_account, player_gender
    from public.client_bot_users
    where id = p_account_id
    for update;

    if not found then
      raise exception 'No account for free pass' using errcode = 'PT409';
    end if;

    select count(*) into passes_promised
    from public.event_signups s
    join public.tournament_events e on e.id = s.event_id
    where s.user_id = p_account_id
      and (p_event_id is null or s.event_id <> p_event_id)
      and s.use_pass = 'regular'
      and s.status in ('signed_up', 'reserved')
      and e.buy_in > 0
      and (not e.free_entry_for_women or player_gender is distinct from 'female')
      and (
        coalesce(e.late_entry_until, e.starts_at) >= now()
        or (e.starts_at at time zone 'Europe/Moscow')::date
          = (now() at time zone 'Europe/Moscow')::date
        or (now() >= e.starts_at and now() < e.starts_at + interval '6 hours')
      );

    if coalesce(passes_on_account, 0) <= passes_promised then
      raise exception 'No free pass available' using errcode = 'PT409';
    end if;

    update public.client_bot_users
    set free_entries = greatest(0, coalesce(free_entries, 0) - 1)
    where id = p_account_id;

    if p_event_id is not null then
      update public.event_signups
      set use_pass = 'regular'
      where event_id = p_event_id
        and user_id = p_account_id
        and status = 'seated'
        and use_pass = 'none';
    end if;

    updated_player := updated_player || jsonb_build_object(
      'accountId', coalesce(nullif(updated_player->>'accountId', ''), p_account_id::text),
      'freePass', 'regular',
      'freePassAtPayment', true,
      'paid', true,
      'paidAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'paymentMethod', p_payment_method
    );
  elsif coalesce(p_refund_pass, false) then
    if coalesce(updated_player->'freePassAtPayment', 'false'::jsonb) = 'true'::jsonb
       and coalesce(updated_player->>'freePass', '') = 'regular' then
      refund_account := p_account_id;
      if refund_account is null
         and coalesce(updated_player->>'accountId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        refund_account := (updated_player->>'accountId')::uuid;
      end if;

      if refund_account is not null then
        update public.client_bot_users
        set free_entries = coalesce(free_entries, 0) + 1
        where id = refund_account;

        if p_event_id is not null then
          update public.event_signups
          set use_pass = 'none'
          where event_id = p_event_id
            and user_id = refund_account
            and status = 'seated'
            and use_pass = 'regular';
        end if;
      end if;

      updated_player := (updated_player - 'freePassAtPayment') || jsonb_build_object(
        'freePass', null,
        'paid', false,
        'paidAt', null,
        'paymentMethod', null
      );
    else
      updated_player := updated_player || jsonb_build_object(
        'paid', false,
        'paidAt', null,
        'paymentMethod', null
      );
    end if;
  else
    updated_player := updated_player || jsonb_build_object(
      'paid', p_paid,
      'paidAt', case when p_paid then to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
      'paymentMethod', case when p_paid then p_payment_method end
    );
  end if;

  update public.tournament_extras
  set data = jsonb_set(extras_data, roster_path || player_index::text, updated_player, false)
  where tournament_id = p_tournament_id;

  return updated_player;
end;
$$;

revoke all on function public.record_tournament_player_pass_payment(
  uuid, text, boolean, text, boolean, boolean, boolean, uuid, uuid
) from public, anon, authenticated;

grant execute on function public.record_tournament_player_pass_payment(
  uuid, text, boolean, text, boolean, boolean, boolean, uuid, uuid
) to service_role;

notify pgrst, 'reload schema';
