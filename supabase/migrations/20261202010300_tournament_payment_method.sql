create or replace function public.record_tournament_player_payment(
  p_tournament_id uuid,
  p_player_id text,
  p_paid boolean,
  p_payment_method text,
  p_settling boolean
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
begin
  if p_paid is null or (
    p_paid and (p_payment_method is null or p_payment_method not in ('transfer', 'card', 'cash'))
  ) then
    raise exception 'Invalid payment method' using errcode = '22023';
  end if;

  select data into extras_data
  from public.tournament_extras
  where tournament_id = p_tournament_id
  for update;

  roster_path := case when p_settling then array['settling', 'players'] else array['players'] end;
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

  updated_player := updated_player || jsonb_build_object(
    'paid', p_paid,
    'paidAt', case when p_paid then to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
    'paymentMethod', case when p_paid then p_payment_method end
  );

  update public.tournament_extras
  set data = jsonb_set(extras_data, roster_path || player_index::text, updated_player, false)
  where tournament_id = p_tournament_id;

  return updated_player;
end;
$$;

revoke all on function public.record_tournament_player_payment(uuid, text, boolean, text, boolean)
  from public, anon, authenticated;
grant execute on function public.record_tournament_player_payment(uuid, text, boolean, text, boolean)
  to service_role;
