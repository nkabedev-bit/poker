-- A stage is counted separately among playing levels and breaks in the blind grid.
alter table public.tournament_events
  add column if not exists late_entry_stage text check (late_entry_stage ~ '^(break|level):[1-9][0-9]{0,3}$'),
  add column if not exists late_entry_finished_at timestamptz;

alter table public.timer_state
  add column if not exists event_id uuid references public.tournament_events(id) on delete set null;

create or replace function public.bind_timer_event()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status <> 'running' or new.current_level_index <> 0 or new.level_started_at is null then
    return new;
  end if;

  -- The timer is shared by the club. Bind the closest published poster once at start,
  -- so a delay, a level change or midnight cannot switch the game to another poster.
  select e.id into new.event_id
  from public.tournament_events e
  where e.is_published and e.late_entry_finished_at is null
    and e.starts_at between new.level_started_at - interval '6 hours' and new.level_started_at + interval '6 hours'
    and ((e.starts_at at time zone 'Europe/Moscow')::date = (new.level_started_at at time zone 'Europe/Moscow')::date
      or e.starts_at <= new.level_started_at)
  order by abs(extract(epoch from (e.starts_at - new.level_started_at))), e.starts_at, e.id
  limit 1;

  if old.event_id is distinct from new.event_id then
    update public.tournament_events
    set late_entry_finished_at = statement_timestamp()
    where id = old.event_id and late_entry_finished_at is null;
  end if;
  return new;
end;
$$;

drop trigger if exists timer_bind_event on public.timer_state;
-- Both start controls set this column, including when its value is null. Level changes
-- and resuming a pause leave it alone.
create trigger timer_bind_event before update of registration_closes_at on public.timer_state
for each row execute function public.bind_timer_event();

create or replace function public.finish_timer_event()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  update public.tournament_events
  set late_entry_finished_at = coalesce(new.finished_at, statement_timestamp())
  where id = new.event_id and late_entry_finished_at is null;
  return new;
end;
$$;

drop trigger if exists timer_finish_event on public.timer_state;
create trigger timer_finish_event after update of status on public.timer_state
for each row
when (old.status is distinct from new.status and new.status in ('finished', 'not_started'))
execute function public.finish_timer_event();

create or replace function public.event_late_entry_window(e public.tournament_events, p_now timestamptz)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  timer public.timer_state%rowtype;
  cutoff_seconds bigint;
  current_seconds integer;
  estimated_at timestamptz;
  is_open boolean := false;
  is_live boolean;
begin
  if e.late_entry_stage is null then
    return jsonb_build_object('open', coalesce(e.late_entry_until, e.starts_at) >= p_now, 'estimatedAt', null);
  end if;
  if e.late_entry_finished_at is not null then
    return jsonb_build_object('open', false, 'estimatedAt', null);
  end if;

  select * into timer from public.timer_state order by (event_id = e.id) desc nulls last, tournament_id limit 1;
  is_live := coalesce(timer.event_id = e.id and timer.status in ('running', 'paused', 'break'), false);

  -- The countdown is the sum of the durations from the stored timer index through
  -- the selected stage, inclusive. The stored index can lag behind a running clock.
  with levels as (
    select row_number() over (order by level_order) - 1 as idx,
      row_number() over (partition by is_break order by level_order) as stage_number,
      is_break,
      case when is_break then coalesce(break_duration_seconds, duration_seconds) else duration_seconds end as seconds
    from public.blind_levels
    where tournament_id = timer.tournament_id
  ), cutoff as (
    select idx from levels
    where is_break = (split_part(e.late_entry_stage, ':', 1) = 'break')
      and stage_number = split_part(e.late_entry_stage, ':', 2)::integer
  )
  select sum(seconds), max(seconds) filter (where idx = timer.current_level_index)
  into cutoff_seconds, current_seconds
  from levels
  where idx between (case when is_live then timer.current_level_index else 0 end) and (select idx from cutoff);

  if is_live then
    if timer.status = 'paused' then
      is_open := cutoff_seconds is not null and
        cutoff_seconds - current_seconds + coalesce(timer.paused_remaining_seconds, current_seconds) > 0;
    elsif timer.level_started_at is not null and cutoff_seconds is not null then
      estimated_at := timer.level_started_at + cutoff_seconds * interval '1 second';
      is_open := estimated_at > p_now;
    end if;
  else
    -- Keep accepting bookings if today's start is delayed. Old unplayed posters expire.
    is_open := p_now < e.starts_at + interval '6 hours';
    if e.starts_at >= p_now and cutoff_seconds is not null then
      estimated_at := e.starts_at + cutoff_seconds * interval '1 second';
    end if;
  end if;

  return jsonb_build_object('open', is_open, 'estimatedAt', case when is_open then estimated_at end);
end;
$$;

create or replace function public.get_event_late_entry_windows(p_event_ids uuid[])
returns jsonb
language sql
stable
set search_path = public
as $$
  select coalesce(jsonb_object_agg(e.id, public.event_late_entry_window(e, statement_timestamp())), '{}'::jsonb)
  from public.tournament_events e where e.id = any(p_event_ids);
$$;

revoke execute on function public.get_event_late_entry_windows(uuid[]) from public, anon;
grant execute on function public.get_event_late_entry_windows(uuid[]) to authenticated, service_role;

-- Enforce the transition at the write as well as in the booking routes. Changing how
-- an existing ticket is paid, cancelling, and seats added by the floor keep working.
create or replace function public.check_late_entry_signup()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  e public.tournament_events%rowtype;
begin
  if new.status not in ('signed_up', 'waitlist') then return new; end if;
  if tg_op = 'UPDATE' and old.status = new.status and old.ticket_type = new.ticket_type then return new; end if;

  select * into e from public.tournament_events where id = new.event_id;
  if e.late_entry_stage is not null and not (public.event_late_entry_window(e, clock_timestamp())->>'open')::boolean then
    raise exception 'Event registration is closed' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists event_signups_check_late_entry on public.event_signups;
create trigger event_signups_check_late_entry after insert or update of status, ticket_type on public.event_signups
for each row execute function public.check_late_entry_signup();

-- Preserve the installed dispatcher's URL and authorisation header.
do $$
declare
  definition text;
  old_cutoff text := 'coalesce(e.late_entry_until, e.starts_at) >= now()';
  new_cutoff text := '(public.event_late_entry_window(e, now())->>''open'')::boolean';
begin
  if to_regprocedure('public.dispatch_expired_waitlist_offers()') is not null then
    definition := pg_get_functiondef('public.dispatch_expired_waitlist_offers()'::regprocedure);
    if strpos(definition, old_cutoff) > 0 then
      execute replace(definition, old_cutoff, new_cutoff);
    end if;
  end if;
end;
$$;

create or replace function public.get_client_live_state(p_include_levels boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  tournament_record public.tournaments%rowtype;
  state_record public.timer_state%rowtype;
  players_data jsonb;
  active_players integer := 0;
  total_players integer := 0;
  levels_json jsonb := null;
  levels_count integer := 0;
  levels_stamp timestamptz;
  linked_event public.tournament_events%rowtype;
begin
  select * into tournament_record
  from public.tournaments
  limit 1;

  if tournament_record.id is null then
    return null;
  end if;

  select * into state_record
  from public.timer_state
  where tournament_id = tournament_record.id
  limit 1;

  select * into linked_event from public.tournament_events where id = state_record.event_id and is_published;

  select coalesce(data->'players', '[]'::jsonb)
  into players_data
  from public.tournament_extras
  where tournament_id = tournament_record.id;

  select
    count(*) filter (where coalesce(item->>'status', '') = 'active'),
    count(*)
  into active_players, total_players
  from jsonb_array_elements(coalesce(players_data, '[]'::jsonb)) as item
  where coalesce(item->>'registrationNumber', '') ~ '^[0-9]+$';

  select count(*), max(updated_at)
  into levels_count, levels_stamp
  from public.blind_levels
  where tournament_id = tournament_record.id;

  if p_include_levels then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', bl.id,
          'levelOrder', bl.level_order,
          'smallBlind', bl.small_blind,
          'bigBlind', bl.big_blind,
          'ante', bl.ante,
          'durationSeconds', bl.duration_seconds,
          'isBreak', bl.is_break,
          'breakDurationSeconds', bl.break_duration_seconds
        )
        order by bl.level_order
      ),
      '[]'::jsonb
    )
    into levels_json
    from public.blind_levels bl
    where bl.tournament_id = tournament_record.id;
  end if;

  return jsonb_build_object(
    'eventId', linked_event.id,
    'lateEntryStage', linked_event.late_entry_stage,
    'lateEntryWindow', case when linked_event.late_entry_stage is not null then
      public.event_late_entry_window(linked_event, statement_timestamp()) end,
    'tournamentName', tournament_record.name,
    'status', coalesce(state_record.status, 'not_started'),
    'currentLevelIndex', coalesce(state_record.current_level_index, 0),
    'levelStartedAt', state_record.level_started_at,
    'pausedRemainingSeconds', state_record.paused_remaining_seconds,
    'registrationClosesAt', case when linked_event.id is null then state_record.registration_closes_at
      else linked_event.late_entry_until end,
    'activePlayers', coalesce(active_players, 0),
    'totalPlayers', coalesce(total_players, 0),
    -- Меняется, когда уровни правили или их стало другое число: приложение по нему
    -- понимает, что сетку блайндов пора перечитать.
    'levelsVersion', coalesce(levels_count, 0)::text || ':' || coalesce(levels_stamp::text, ''),
    'blindLevels', levels_json
  );
end;
$$;
