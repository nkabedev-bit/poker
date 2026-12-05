alter table public.timer_state add column if not exists shotout_qualifier_levels jsonb;

-- Keep the existing clock readers on blind_levels. The first structure is restored
-- when the game ends, with the original level IDs and re-entry settings.
create or replace function public.restore_shotout_blinds()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  delete from public.blind_levels where tournament_id = new.tournament_id;
  insert into public.blind_levels
  select * from jsonb_populate_recordset(null::public.blind_levels, old.shotout_qualifier_levels);
  new.shotout_qualifier_levels := null;
  return new;
end;
$$;

drop trigger if exists restore_shotout_blinds on public.timer_state;
create trigger restore_shotout_blinds before update of status on public.timer_state
for each row when (
  old.shotout_qualifier_levels is not null and new.status in ('finished', 'not_started')
)
execute function public.restore_shotout_blinds();

-- Find one survivor per configured table and claim the transition under the same
-- roster lock used by seating and eliminations.
create or replace function public.start_shotout_final(
  p_tournament_id uuid default null,
  p_public_token text default null
)
returns boolean
language plpgsql
set search_path = public
as $$
declare
  tournament public.tournaments%rowtype;
  timer public.timer_state%rowtype;
  event public.tournament_events%rowtype;
  extras jsonb;
  settings jsonb;
  players jsonb;
  finalists jsonb;
  opening_levels jsonb;
  final_levels jsonb;
  table_count integer;
  final_stack integer;
  final_format integer;
  final_seats integer[];
  reentry_closes_at timestamptz;
  reentry_cutoff_exists boolean;
  now_at timestamptz;
begin
  select * into tournament from public.tournaments
  where id = p_tournament_id or public_token = p_public_token;
  if not found then return false; end if;

  -- Screen polls for ordinary tournaments do not need a row lock.
  select data into extras from public.tournament_extras where tournament_id = tournament.id;
  if extras#>>'{settings,tournamentFormat}' is distinct from 'shotout'
     or extras->>'shotoutFinalStartedAt' is not null then return false; end if;

  select data into extras from public.tournament_extras where tournament_id = tournament.id for update;
  settings := extras->'settings';
  if settings->>'tournamentFormat' is distinct from 'shotout'
     or extras->>'shotoutFinalStartedAt' is not null then return false; end if;

  players := coalesce(extras->'players', '[]'::jsonb);
  table_count := (settings->>'tablesCount')::integer;
  final_levels := settings#>'{shotoutFinal,levels}';
  final_stack := (settings#>>'{shotoutFinal,stack}')::integer;
  if table_count is null or table_count not in (3, 4)
     or coalesce(final_stack, 0) <= 0 or jsonb_typeof(final_levels) is distinct from 'array'
     or (final_levels#>>'{0,isBreak}')::boolean is distinct from false then return false; end if;

  select jsonb_agg(player order by (player->>'table')::integer) into finalists
  from jsonb_array_elements(players) player
  where player->>'status' = 'active' and player->>'table' is not null and player->>'seat' is not null;

  if coalesce(jsonb_array_length(finalists), 0) <> table_count or exists (
    select 1 from jsonb_array_elements(finalists) with ordinality as seats(player, position)
    where (player->>'table')::integer <> position
  ) then return false; end if;

  select * into timer from public.timer_state where tournament_id = tournament.id for update;
  if not found or timer.status not in ('running', 'paused', 'break') then return false; end if;

  now_at := clock_timestamp();
  select * into event from public.tournament_events where id = timer.event_id;
  if tournament.registration_status = 'open' and (
    case when event.late_entry_stage is not null or event.late_entry_until is not null then
      coalesce((public.event_late_entry_window(event, now_at)->>'open')::boolean, false)
    else coalesce(timer.registration_closes_at > now_at, false) end
  ) then return false; end if;

  -- A player who still has an available re-entry can come back to their table.
  if coalesce((settings->>'reentryEnabled')::boolean, false) and exists (
    select from jsonb_array_elements(players) player
    where player->>'status' = 'eliminated' and player->>'shotoutExitOrder' is not null
      and (settings->>'bountyType' in ('wanted', 'progressive')
        or coalesce((player->>'rebuys')::integer, 0) < coalesce((settings->>'maxReentries')::integer, 1))
  ) then
    with levels as (
      select row_number() over (order by level_order) - 1 as idx, reentry_closes,
        case when is_break then coalesce(break_duration_seconds, duration_seconds) else duration_seconds end as seconds
      from public.blind_levels where tournament_id = tournament.id
    ), cutoff as (select min(idx) as idx from levels where reentry_closes)
    select cutoff.idx is not null,
      timer.level_started_at + coalesce(sum(levels.seconds), 0) * interval '1 second'
    into reentry_cutoff_exists, reentry_closes_at
    from cutoff left join levels on levels.idx >= timer.current_level_index and levels.idx < cutoff.idx
    group by cutoff.idx
    having cutoff.idx is null or cutoff.idx > timer.current_level_index;

    if found and (not reentry_cutoff_exists or timer.status = 'paused' or reentry_closes_at > now_at) then
      return false;
    end if;
  end if;

  final_format := coalesce((extras#>>'{tableFormats,0}')::integer, (settings->>'maxPlayersPerTable')::integer, 10);
  final_seats := case when final_format in (6, 7) then array[1, 2, 4, 6] else array[1, 2, 3, 4] end;

  with qualifying_players as (
    select player, ordinality,
      row_number() over (
        partition by player->>'table'
        order by (player->>'status' = 'active') desc, (player->>'shotoutExitOrder')::integer desc nulls last
      ) as table_place
    from jsonb_array_elements(players) with ordinality as roster(player, ordinality)
    where player->>'shotoutExitOrder' is not null or exists (
      select from jsonb_array_elements(finalists) finalist where finalist->>'id' = player->>'id'
    )
  ), ranked as (
    select *, rank() over (order by table_place) as overall_place from qualifying_players
  )
  select jsonb_agg(
    case
      when ranked.table_place = 1 then roster.player || jsonb_build_object(
        'shotoutTable', (roster.player->>'table')::integer, 'shotoutTablePlace', 1,
        'table', 1, 'seat', final_seats[(roster.player->>'table')::integer],
        'seatLabel', case when final_format in (6, 7) and (roster.player->>'table')::integer = 2
          then '2/3' else final_seats[(roster.player->>'table')::integer]::text end,
        'stack', final_stack, 'shotoutOpeningBountyChips', coalesce((roster.player->>'bountyChipsTotal')::numeric, 0)
      )
      when ranked.table_place > 1 then roster.player || jsonb_build_object(
        'shotoutTable', (roster.player->>'table')::integer, 'shotoutTablePlace', ranked.table_place,
        'finishPlace', ranked.overall_place
      )
      when roster.player->>'status' = 'active' then roster.player || jsonb_build_object('status', 'eliminated')
      else roster.player
    end order by roster.ordinality
  ) into players
  from jsonb_array_elements(players) with ordinality as roster(player, ordinality)
  left join ranked on ranked.ordinality = roster.ordinality;

  select jsonb_agg(to_jsonb(level) order by level_order) into opening_levels
  from public.blind_levels level where tournament_id = tournament.id;
  if opening_levels is null then return false; end if;

  delete from public.blind_levels where tournament_id = tournament.id;
  insert into public.blind_levels (
    tournament_id, level_order, small_blind, big_blind, ante,
    duration_seconds, is_break, break_duration_seconds, reentry_closes, double_reentry_available
  )
  select tournament.id, ordinality, (level->>'smallBlind')::integer, (level->>'bigBlind')::integer,
    (level->>'ante')::integer, (level->>'durationSeconds')::integer, (level->>'isBreak')::boolean,
    (level->>'breakDurationSeconds')::integer, ordinality = 1, false
  from jsonb_array_elements(final_levels) with ordinality as levels(level, ordinality);

  update public.timer_state
  set status = 'running', current_level_index = 0, level_started_at = now_at,
    paused_remaining_seconds = null, shotout_qualifier_levels = opening_levels
  where tournament_id = tournament.id;

  if event.id is not null then
    update public.tournament_events set late_entry_finished_at = now_at
    where id = event.id and late_entry_finished_at is null;
  end if;

  update public.tournament_extras
  set data = extras || jsonb_build_object(
    'players', players, 'tableMerge', null, 'chipCount', null,
    'shotoutFinalStartedAt', now_at, 'shotoutFinalChipBank', final_stack::bigint * table_count
  )
  where tournament_id = tournament.id;

  return true;
end;
$$;

revoke execute on function public.start_shotout_final(uuid, text) from public, anon, authenticated;
grant execute on function public.start_shotout_final(uuid, text) to service_role;

-- The shared knockout RPC still owns payouts, counters and the final-stage ordering.
-- In qualifying play store elimination order, since a late entrant or a restored
-- player can still change the local places until the final freezes the brackets.
create or replace function public.record_shotout_elimination(
  p_tournament_id uuid, p_eliminated_id text, p_killers jsonb, p_bounty_chip_award numeric,
  p_mystery_points numeric, p_uses_reentry boolean, p_is_bounty boolean,
  p_reentry_double boolean, p_progressive boolean
)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  extras jsonb;
  players jsonb;
  victim jsonb;
  result jsonb;
  victim_table integer;
  exit_order integer;
  qualifying boolean;
begin
  select data into extras from public.tournament_extras where tournament_id = p_tournament_id for update;
  players := extras->'players';
  select player into victim from jsonb_array_elements(players) player where player->>'id' = p_eliminated_id;
  if victim->>'status' is distinct from 'active' or victim->>'seat' is null then
    raise exception 'Игрок уже выбыл или не рассажен' using errcode = 'PT409';
  end if;

  qualifying := extras->>'shotoutFinalStartedAt' is null;
  victim_table := (victim->>'table')::integer;
  if qualifying then
    if victim_table is null or (not p_uses_reentry and (
      select count(*) from jsonb_array_elements(players) player
      where player->>'status' = 'active' and (player->>'table')::integer = victim_table and player->>'seat' is not null
    ) < 2) then
      raise exception 'За столом остался один игрок' using errcode = 'PT409';
    end if;
    if exists (
      select from jsonb_array_elements(p_killers) killer
      where not exists (
        select from jsonb_array_elements(players) player where player->>'id' = killer->>'id'
          and player->>'status' = 'active' and (player->>'table')::integer = victim_table
      )
    ) then
      raise exception 'Выберите выбившего игрока с того же стола' using errcode = 'PT409';
    end if;
  elsif p_uses_reentry then
    raise exception 'Ре-энтри закрыт на финале Shotout' using errcode = 'PT409';
  end if;

  result := public.record_player_elimination(
    p_tournament_id, p_eliminated_id, p_killers, p_bounty_chip_award, p_mystery_points,
    p_uses_reentry, p_is_bounty, p_reentry_double, p_progressive
  );
  if qualifying and not p_uses_reentry then
    select coalesce(max((player->>'shotoutExitOrder')::integer), 0) + 1 into exit_order
    from jsonb_array_elements(players) player;
    select jsonb_agg(
      case when player->>'id' = p_eliminated_id then player || jsonb_build_object(
        'finishPlace', null, 'shotoutExitOrder', exit_order
      ) when player->>'status' = 'active' then player || jsonb_build_object('finishPlace', null) else player end
      order by ordinality
    ) into players
    from jsonb_array_elements(result->'players') with ordinality as roster(player, ordinality);
    update public.tournament_extras
    set data = jsonb_set(data, '{players}', players)
    where tournament_id = p_tournament_id;
    return jsonb_build_object('players', players, 'finishPlace', null, 'tournamentFinished', false);
  end if;
  return result;
end;
$$;

revoke execute on function public.record_shotout_elimination(uuid, text, jsonb, numeric, numeric, boolean, boolean, boolean, boolean) from public, anon, authenticated;
grant execute on function public.record_shotout_elimination(uuid, text, jsonb, numeric, numeric, boolean, boolean, boolean, boolean) to service_role;

create or replace function public.cancel_shotout_elimination(
  p_tournament_id uuid, p_eliminated_id text, p_finish_place integer, p_killers jsonb,
  p_mystery_points numeric, p_uses_reentry boolean, p_players_before jsonb,
  p_reentry_double boolean, p_progressive boolean, p_victim_progressive numeric
)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  extras jsonb;
  victim jsonb;
  updated_players jsonb;
  victim_table integer;
  seat_number integer;
  table_format integer;
  qualifies boolean;
begin
  select data into extras from public.tournament_extras where tournament_id = p_tournament_id for update;
  select player into victim from jsonb_array_elements(extras->'players') player where player->>'id' = p_eliminated_id;
  if victim is null then raise exception 'Игрок не участвует в турнире' using errcode = 'PT409'; end if;

  qualifies := extras->>'shotoutFinalStartedAt' is null;
  if not qualifies and coalesce((victim->>'shotoutTablePlace')::integer, 0) <> 1 then
    raise exception 'Первый этап Shotout уже завершён' using errcode = 'PT409';
  end if;

  if not p_uses_reentry then
    victim_table := (victim->>'table')::integer;
    table_format := coalesce((extras->'tableFormats'->>(victim_table - 1))::integer,
      (extras#>>'{settings,maxPlayersPerTable}')::integer, 10);
    select seat into seat_number
    from unnest(case table_format when 6 then array[1, 2, 4, 6, 7, 9] when 7 then array[1, 2, 4, 5, 6, 7, 9]
      else array(select generate_series(1, least(table_format, 10))) end) seat
    where not exists (
      select from jsonb_array_elements(extras->'players') player where player->>'status' = 'active'
        and (player->>'table')::integer = victim_table and (player->>'seat')::integer = seat
    )
    order by (seat = (victim->>'seat')::integer) desc, seat
    limit 1;
    if seat_number is null then raise exception 'За столом игрока нет свободных мест' using errcode = 'PT409'; end if;
  end if;

  updated_players := public.cancel_player_elimination(
    p_tournament_id, p_eliminated_id, p_finish_place, p_killers, p_mystery_points,
    p_uses_reentry, p_players_before, p_reentry_double, p_progressive, p_victim_progressive
  );

  if not p_uses_reentry then
    select jsonb_agg(case when player->>'id' = p_eliminated_id then
      (player - 'shotoutExitOrder') || jsonb_build_object(
        'seat', seat_number,
        'seatLabel', case when table_format in (6, 7) and seat_number in (2, 7) then
          format('%s/%s', seat_number, seat_number + 1) else seat_number::text end
      )
      else player end order by ordinality) into updated_players
    from jsonb_array_elements(updated_players) with ordinality as roster(player, ordinality);
    update public.tournament_extras set data = jsonb_set(data, '{players}', updated_players)
    where tournament_id = p_tournament_id;
  end if;
  return updated_players;
end;
$$;

revoke execute on function public.cancel_shotout_elimination(uuid, text, integer, jsonb, numeric, boolean, jsonb, boolean, boolean, numeric) from public, anon, authenticated;
grant execute on function public.cancel_shotout_elimination(uuid, text, integer, jsonb, numeric, boolean, jsonb, boolean, boolean, numeric) to service_role;

-- A seating or registration request that started just before the final may reach the
-- roster lock just after it. Enforce the cutoff under the lock as well as in the UI.
create or replace function public.protect_shotout_final_roster()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.data->>'shotoutFinalStartedAt' is null then
    if exists (select from public.timer_state where tournament_id = new.tournament_id and shotout_qualifier_levels is not null) then
      raise exception 'Финал Shotout уже начался. Обновите список игроков.' using errcode = 'PT409';
    end if;
    return new;
  end if;

  if exists (
    select from jsonb_array_elements(new.data->'players') player
    where player->>'status' = 'active' and (
      player->>'shotoutTablePlace' is distinct from '1' or player->>'table' is distinct from '1'
    )
  ) then
    raise exception 'За финальным столом Shotout могут играть только победители столов' using errcode = 'PT409';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_shotout_final_roster on public.tournament_extras;
create trigger protect_shotout_final_roster before update of data on public.tournament_extras
for each row when (old.data->>'shotoutFinalStartedAt' is not null or new.data->>'shotoutFinalStartedAt' is not null)
execute function public.protect_shotout_final_roster();

-- The last table can finish while re-entry is still open. Recheck the cutoff even
-- when the hall screen and desk are disconnected and no further knockout arrives.
select cron.schedule(
  'start-ready-shotout-finals', '* * * * *',
  $$
    select public.start_shotout_final(extras.tournament_id)
    from public.tournament_extras extras
    join public.timer_state timer using (tournament_id)
    where extras.data#>>'{settings,tournamentFormat}' = 'shotout'
      and extras.data->>'shotoutFinalStartedAt' is null
      and timer.status in ('running', 'paused', 'break');
  $$
);
