begin;

-- Keep the bank total for older players whose add-on chips were derived from the setting.
update public.tournament_extras as extras
set data = jsonb_set(extras.data, '{players}', (
  select jsonb_agg(
    case when player->>'addonChipsTotal' is null and (player->>'addons')::numeric > 0
      then player || jsonb_build_object(
        'addonChipsTotal',
        (player->>'addons')::numeric * coalesce((extras.data #>> '{settings,addonChips}')::numeric, 15000)
      )
      else player
    end order by position
  )
  from jsonb_array_elements(extras.data->'players') with ordinality as players(player, position)
))
where exists (
  select 1
  from jsonb_array_elements(extras.data->'players') as players(player)
  where player->>'addonChipsTotal' is null and (player->>'addons')::numeric > 0
);

-- Saving settings and issuing an add-on can happen at the same time. Merge the
-- settings into the current row so a save cannot overwrite a just-updated roster.
create or replace function public.patch_tournament_settings(
  p_tournament_id uuid,
  p_settings jsonb,
  p_pts jsonb
)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.tournament_extras as extras (tournament_id, data)
  values (p_tournament_id, jsonb_build_object('settings', p_settings, 'pts', p_pts))
  on conflict (tournament_id) do update
  set data = extras.data || jsonb_build_object(
    'settings', coalesce(extras.data->'settings', '{}'::jsonb) || p_settings,
    'pts', coalesce(extras.data->'pts', '{}'::jsonb) || p_pts
  ) || case
    when coalesce(extras.data #> '{settings,maxPlayersPerTable}', '10'::jsonb)
      is distinct from p_settings->'maxPlayersPerTable'
    then '{"tableFormats": []}'::jsonb
    else '{}'::jsonb
  end;
$$;

create or replace function public.add_tournament_player_addon(
  p_tournament_id uuid,
  p_player_id text,
  p_chips integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  extras_data jsonb;
  settings_data jsonb;
  configured_chips numeric;
  player jsonb;
  player_index integer;
  addons integer;
  addon_chips_total numeric;
begin
  select data into extras_data
  from public.tournament_extras
  where tournament_id = p_tournament_id
  for update;

  if not found then
    return null;
  end if;

  settings_data := extras_data->'settings';
  configured_chips := coalesce((settings_data->>'addonChips')::numeric, 15000);
  if settings_data->'addonEnabled' is distinct from 'true'::jsonb then
    raise sqlstate 'PT409' using message = 'Addons disabled';
  end if;
  if p_chips is null or p_chips <= 0 or p_chips <> configured_chips then
    raise sqlstate 'PT409' using message = 'Addon settings changed';
  end if;

  select item, position - 1 into player, player_index
  from jsonb_array_elements(extras_data->'players') with ordinality as players(item, position)
  where item->>'id' = p_player_id;

  if not found then
    return null;
  end if;
  if player->>'status' is distinct from 'active' then
    raise sqlstate 'PT409' using message = 'Player is not active';
  end if;

  addons := coalesce(floor((player->>'addons')::numeric)::integer, 0);
  if addons >= greatest(1, coalesce(floor((settings_data->>'maxAddons')::numeric)::integer, 1)) then
    return null;
  end if;

  addon_chips_total := coalesce((player->>'addonChipsTotal')::numeric, addons * configured_chips);
  player := player || jsonb_build_object(
    'addons', addons + 1,
    'addonChipAmounts', coalesce(player->'addonChipAmounts', '[]'::jsonb) || jsonb_build_array(p_chips),
    'addonChipsTotal', round(addon_chips_total + p_chips, 6),
    'stack', round(coalesce((player->>'stack')::numeric, 0) + p_chips, 6)
  );

  update public.tournament_extras
  set data = jsonb_set(extras_data, array['players', player_index::text], player)
  where tournament_id = p_tournament_id;

  return player;
end;
$$;

create or replace function public.cancel_tournament_player_addon(
  p_tournament_id uuid,
  p_player_id text,
  p_expected_addons integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  extras_data jsonb;
  player jsonb;
  player_index integer;
  addons integer;
  amounts jsonb;
  addon_chips_total numeric;
  chips_to_remove numeric;
begin
  select data into extras_data
  from public.tournament_extras
  where tournament_id = p_tournament_id
  for update;

  if not found then
    return null;
  end if;

  select item, position - 1 into player, player_index
  from jsonb_array_elements(extras_data->'players') with ordinality as players(item, position)
  where item->>'id' = p_player_id;

  addons := coalesce(floor((player->>'addons')::numeric)::integer, 0);
  if addons < 1 or addons is distinct from p_expected_addons then
    return null;
  end if;

  amounts := coalesce(player->'addonChipAmounts', '[]'::jsonb);
  addon_chips_total := coalesce((player->>'addonChipsTotal')::numeric, 0);
  chips_to_remove := coalesce((amounts->>-1)::numeric, addon_chips_total / addons);
  player := player || jsonb_build_object(
    'addons', addons - 1,
    'addonChipAmounts', amounts - (-1),
    'addonChipsTotal', greatest(0, round(addon_chips_total - chips_to_remove, 6)),
    'stack', greatest(0, round(coalesce((player->>'stack')::numeric, 0) - chips_to_remove, 6))
  );

  update public.tournament_extras
  set data = jsonb_set(extras_data, array['players', player_index::text], player)
  where tournament_id = p_tournament_id;

  return player;
end;
$$;

revoke all on function public.patch_tournament_settings(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.patch_tournament_settings(uuid, jsonb, jsonb) to authenticated, service_role;

revoke all on function public.add_tournament_player_addon(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.add_tournament_player_addon(uuid, text, integer) to service_role;

revoke all on function public.cancel_tournament_player_addon(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.cancel_tournament_player_addon(uuid, text, integer) to service_role;

notify pgrst, 'reload schema';

commit;
