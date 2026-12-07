alter table public.tournament_results
  add column if not exists chip_lead_break_streak integer check (chip_lead_break_streak >= 0);

-- Keep the qualifying breaks in the same sequence when Shotout swaps blind structures.
alter table public.timer_state add column if not exists shotout_break_offset integer not null default 0;

create function public.set_shotout_break_offset()
returns trigger language plpgsql set search_path = '' as $$
begin
  with levels as (
    select row_number() over (order by level_order) - 1 as idx, is_break,
      case when is_break then coalesce(break_duration_seconds, duration_seconds)
           else duration_seconds end as seconds
    from jsonb_to_recordset(new.shotout_qualifier_levels) as level(
      level_order integer, is_break boolean, break_duration_seconds integer, duration_seconds integer
    )
  ), remaining as (
    select idx, coalesce(sum(seconds) over (order by idx rows between unbounded preceding and 1 preceding), 0) as starts_after
    from levels where idx >= old.current_level_index
  )
  select count(*) into new.shotout_break_offset
  from levels left join remaining using (idx)
  where is_break and (
    idx <= old.current_level_index or (
      old.status in ('running', 'break')
      and starts_after <= extract(epoch from new.level_started_at - old.level_started_at)
    )
  );
  return new;
end;
$$;

create trigger set_shotout_break_offset before update of shotout_qualifier_levels on public.timer_state
for each row when (old.shotout_qualifier_levels is null and new.shotout_qualifier_levels is not null)
execute function public.set_shotout_break_offset();

-- One count per scheduled break per session. A dealer may correct their table while
-- the break is active. The lock taken by the original save serializes these corrections.
create table public.tournament_break_chip_counts (
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  started_at timestamptz not null,
  break_number integer not null check (break_number > 0),
  stacks_by_table jsonb not null default '{}'::jsonb,
  leader_ids text[] not null default '{}',
  primary key (tournament_id, started_at, break_number)
);

alter table public.tournament_break_chip_counts enable row level security;
grant select (tournament_id, started_at, break_number, leader_ids)
  on public.tournament_break_chip_counts to authenticated;
grant select, insert, update on public.tournament_break_chip_counts to service_role;
create policy "authenticated chip count read" on public.tournament_break_chip_counts
  for select to authenticated using (true);

alter function public.save_table_chip_count(uuid, integer, integer, jsonb, text)
  rename to apply_table_chip_count;

create function public.save_table_chip_count(
  p_tournament_id uuid,
  p_table integer,
  p_level_index integer,
  p_stacks jsonb,
  p_counted_by text default null
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  chip_count jsonb;
  extras jsonb;
  session_start timestamptz;
  ordinal integer;
  counts jsonb;
  leaders text[];
begin
  chip_count := public.apply_table_chip_count(p_tournament_id, p_table, p_level_index, p_stacks, p_counted_by);

  select data into extras from public.tournament_extras where tournament_id = p_tournament_id;
  session_start := nullif(extras#>>'{settings,sheetsSessionStartedAt}', '')::timestamptz;
  if session_start is null then return chip_count; end if;

  select count(*) filter (where is_break) into ordinal
  from (
    select is_break from public.blind_levels
    where tournament_id = p_tournament_id order by level_order limit p_level_index + 1
  ) levels;

  if extras->>'shotoutFinalStartedAt' is not null then
    select ordinal + shotout_break_offset into ordinal
    from public.timer_state where tournament_id = p_tournament_id;
  end if;

  select stacks_by_table into counts from public.tournament_break_chip_counts
  where tournament_id = p_tournament_id and started_at = session_start and break_number = ordinal;
  counts := coalesce(counts, '{}'::jsonb) || jsonb_build_object(p_table::text, p_stacks);

  -- Use the submitted stacks of the active players at each table. A new or moved
  -- player needs a count at their current table before it confirms tournament leaders.
  with active_stacks as (
    select player->>'id' as id,
      (counts->(player->>'table')->>(player->>'id'))::integer as stack
    from jsonb_array_elements(extras->'players') as roster(player)
    where player->>'status' = 'active'
      and player->>'seat' ~ '^[1-9][0-9]*$'
      and player->>'table' ~ '^[1-9][0-9]*$'
  )
  select array_agg(id order by id) filter (where stack = (select max(stack) from active_stacks))
  into leaders
  from active_stacks having count(*) = count(stack);

  insert into public.tournament_break_chip_counts (
    tournament_id, started_at, break_number, stacks_by_table, leader_ids
  ) values (p_tournament_id, session_start, ordinal, counts, coalesce(leaders, '{}'))
  on conflict (tournament_id, started_at, break_number) do update
    set stacks_by_table = excluded.stacks_by_table, leader_ids = excluded.leader_ids;

  return chip_count;
end;
$$;

revoke all on function public.save_table_chip_count(uuid, integer, integer, jsonb, text) from public, anon, authenticated;
grant execute on function public.save_table_chip_count(uuid, integer, integer, jsonb, text) to service_role;

notify pgrst, 'reload schema';
