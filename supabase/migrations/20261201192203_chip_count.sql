-- Чип-каунт на перерыве.
--
-- На перерыве дилеры, флоры и админы вносят в мини-приложении стеки игроков по столам, и
-- экран в зале показывает их стол за столом. Стол сохраняют целиком: стеки ложатся в
-- data->'players'[*].stack, а отметка «стол посчитан» — в data->'chipCount':
--
--   { "levelIndex": 7, "hidden": false,
--     "tables": { "1": { "countedAt": "…", "countedBy": "Саша" } } }
--
-- levelIndex — перерыв, на котором считали: на следующем перерыве отметки начинаются
-- заново. hidden — флор убрал чип-каунт с экрана до конца этого перерыва.
--
-- Всё пишется под блокировкой строки турнира: два дилера, сохраняющие свои столы в одну
-- секунду, и вылет, записанный в ту же секунду, не перезаписывают друг друга. Если состав
-- стола поменялся, пока дилер вносил фишки (пересадка, вылет), сохранение отклоняется.
--
-- Эти функции вызываются сервером мини-приложения после проверки роли.

-- Recheck the effective break while locking the clock against a manual advance.
create or replace function public.assert_chip_count_break(
  p_tournament_id uuid,
  p_level_index integer
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  clock public.timer_state%rowtype;
  on_break boolean;
begin
  select * into clock
  from public.timer_state
  where tournament_id = p_tournament_id
  for share;

  if not found or p_level_index is null or p_level_index < clock.current_level_index
    or clock.status not in ('running', 'break', 'paused') then
    raise exception 'Chip count break changed' using errcode = 'P0001';
  end if;

  if clock.status = 'paused' or clock.level_started_at is null then
    select is_break and coalesce(clock.paused_remaining_seconds, break_duration_seconds, duration_seconds) > 0
    into on_break
    from public.blind_levels
    where tournament_id = p_tournament_id
    order by level_order
    offset p_level_index limit 1;

    on_break := on_break and p_level_index = clock.current_level_index;
  else
    with levels as (
      select row_number() over (order by level_order) - 1 as level_index,
        is_break, case when is_break then coalesce(break_duration_seconds, duration_seconds)
                       else duration_seconds end as duration
      from public.blind_levels
      where tournament_id = p_tournament_id
    ), timeline as (
      select level_index, is_break, duration,
        sum(duration) over (order by level_index) as ends_after
      from levels
      where level_index >= clock.current_level_index
    )
    select is_break and level_index = p_level_index
    into on_break
    from timeline
    where ends_after > greatest(0, extract(epoch from clock_timestamp() - clock.level_started_at))
    order by level_index
    limit 1;
  end if;

  if on_break is distinct from true then
    raise exception 'Chip count break changed' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.assert_chip_count_break(uuid, integer) from public, anon, authenticated;
grant execute on function public.assert_chip_count_break(uuid, integer) to service_role;

create or replace function public.save_table_chip_count(
  p_tournament_id uuid,
  p_table integer,
  p_level_index integer,
  p_stacks jsonb,
  p_counted_by text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  extras_row public.tournament_extras%rowtype;
  item jsonb;
  updated_players jsonb := '[]'::jsonb;
  matched integer := 0;
  seated integer := 0;
  chip_count jsonb;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if p_table is null or p_table < 1 or p_table > 50 then
    raise exception 'Invalid table' using errcode = 'P0001';
  end if;

  if coalesce(jsonb_typeof(p_stacks), '') <> 'object' then
    raise exception 'Invalid stacks' using errcode = 'P0001';
  end if;

  perform public.assert_chip_count_break(p_tournament_id, p_level_index);

  select * into extras_row
  from public.tournament_extras
  where tournament_id = p_tournament_id
  for update;

  if not found then
    raise exception 'Tournament extras not found' using errcode = 'P0002';
  end if;

  for item in select * from jsonb_array_elements(coalesce(extras_row.data->'players', '[]'::jsonb)) loop
    if item->>'status' = 'active'
      and item->>'table' = p_table::text
      and coalesce(item->>'seat', '') ~ '^[1-9][0-9]*$' then
      seated := seated + 1;

      if p_stacks ? (item->>'id') then
        if coalesce(jsonb_typeof(p_stacks->(item->>'id')), '') <> 'number'
          or coalesce(p_stacks->>(item->>'id'), '') !~ '^[1-9][0-9]{0,8}$' then
          raise exception 'Invalid stacks' using errcode = 'P0001';
        end if;

        if (p_stacks->>(item->>'id'))::integer > 100000000 then
          raise exception 'Invalid stacks' using errcode = 'P0001';
        end if;

        item := item || jsonb_build_object('stack', p_stacks->(item->>'id'));
        matched := matched + 1;
      end if;
    end if;

    updated_players := updated_players || item;
  end loop;

  -- Every stack has found its player, and every player at the table has a stack.
  if matched = 0 or matched <> (select count(*) from jsonb_object_keys(p_stacks)) or matched <> seated then
    raise exception 'Table % changed', p_table using errcode = 'P0001';
  end if;

  chip_count := extras_row.data->'chipCount';
  if coalesce(jsonb_typeof(chip_count), '') <> 'object'
    or (chip_count->>'levelIndex') is distinct from p_level_index::text then
    chip_count := jsonb_build_object('levelIndex', p_level_index, 'hidden', false, 'tables', '{}'::jsonb);
  end if;

  if coalesce(jsonb_typeof(chip_count->'tables'), '') <> 'object' then
    chip_count := chip_count || jsonb_build_object('tables', '{}'::jsonb);
  end if;

  chip_count := jsonb_set(
    chip_count,
    array['tables', p_table::text],
    jsonb_build_object('countedAt', stamp, 'countedBy', p_counted_by),
    true
  );

  update public.tournament_extras
  set data = extras_row.data || jsonb_build_object('players', updated_players, 'chipCount', chip_count)
  where tournament_id = p_tournament_id;

  return chip_count;
end;
$$;

revoke all on function public.save_table_chip_count(uuid, integer, integer, jsonb, text) from public, anon, authenticated;
grant execute on function public.save_table_chip_count(uuid, integer, integer, jsonb, text) to service_role;

create or replace function public.set_chip_count_hidden(
  p_tournament_id uuid,
  p_level_index integer,
  p_hidden boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  extras_row public.tournament_extras%rowtype;
  chip_count jsonb;
begin
  perform public.assert_chip_count_break(p_tournament_id, p_level_index);

  select * into extras_row
  from public.tournament_extras
  where tournament_id = p_tournament_id
  for update;

  if not found then
    raise exception 'Tournament extras not found' using errcode = 'P0002';
  end if;

  chip_count := extras_row.data->'chipCount';
  if coalesce(jsonb_typeof(chip_count), '') <> 'object'
    or (chip_count->>'levelIndex') is distinct from p_level_index::text then
    chip_count := jsonb_build_object('levelIndex', p_level_index, 'tables', '{}'::jsonb);
  end if;

  chip_count := chip_count || jsonb_build_object('hidden', coalesce(p_hidden, false));

  update public.tournament_extras
  set data = extras_row.data || jsonb_build_object('chipCount', chip_count)
  where tournament_id = p_tournament_id;

  return chip_count;
end;
$$;

revoke all on function public.set_chip_count_hidden(uuid, integer, boolean) from public, anon, authenticated;
grant execute on function public.set_chip_count_hidden(uuid, integer, boolean) to service_role;

notify pgrst, 'reload schema';
