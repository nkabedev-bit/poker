begin;
create table public.game_control (
  singleton boolean primary key default true check(singleton),
  parallel_enabled boolean not null default false,
  allow_double_booking boolean not null default false
);
insert into public.game_control default values;
alter table public.game_control enable row level security;
create policy manage_game_control on public.game_control for all to authenticated using(true) with check(true);
revoke all on public.game_control from anon,public;
grant select,update on public.game_control to authenticated,service_role;

-- An immutable start key also disambiguates legacy history/finance APIs keyed by millisecond.
create table public.game_runs (
  game_id uuid primary key references public.tournaments(id) on delete restrict,
  started_at timestamptz not null unique
);
alter table public.game_runs enable row level security;
create policy read_game_runs on public.game_runs for select to authenticated using(true);
revoke all on public.game_runs from anon,public,authenticated,service_role;
grant select on public.game_runs to authenticated, service_role;

create function public.get_game_state(p_game uuid) returns jsonb language sql stable set search_path=public as $$
  select jsonb_build_object('tournament',to_jsonb(t),'timerState',to_jsonb(s),
    'blindLevels',coalesce((select jsonb_agg(to_jsonb(b) order by b.level_order)
      from blind_levels b where b.tournament_id=t.id),'[]'),'extras',x.data)
  from tournaments t join timer_state s on s.tournament_id=t.id
    left join tournament_extras x on x.tournament_id=t.id
  where t.poster_id=p_game;
$$;
revoke all on function public.get_game_state(uuid) from public,anon;
grant execute on function public.get_game_state(uuid) to authenticated,service_role;

create function public.guard_game_start() returns trigger language plpgsql security definer set search_path=public as $$
declare
  linked boolean;
  other_count int;
  has_legacy boolean;
  multiple boolean;
  stamp timestamptz;
begin
  select poster_id is not null into linked from tournaments where id=new.tournament_id;
  if linked then
    new.event_id := new.tournament_id;
    if old.status='finished' and new.status <> 'finished' then
      raise exception 'Завершённая игра хранится в архиве. Создайте новую афишу';
    end if;
  end if;
  if new.status not in ('running','paused','break') or old.status in ('running','paused','break') then return new; end if;
  -- Serialize starts, including simultaneous clicks from different floor managers.
  select parallel_enabled into strict multiple from game_control where singleton for update;
  select count(*),bool_or(t.poster_id is null) into other_count,has_legacy
    from timer_state s join tournaments t on t.id=s.tournament_id
    where s.tournament_id<>new.tournament_id and s.status in ('running','paused','break');
  if other_count>0 and (not linked or has_legacy or not multiple or other_count>=2) then
    raise exception 'Нельзя запустить ещё одну игру. Проверьте активные турниры и настройки клуба';
  end if;
  if not linked then return new; end if;
  if new.status <> 'running' or new.level_started_at is null or not exists (
    select from tournament_events where id=new.tournament_id and is_published and late_entry_finished_at is null
  ) then raise exception 'Сначала опубликуйте афишу'; end if;
  stamp:=date_trunc('milliseconds',new.level_started_at);
  while exists (select from game_runs where started_at=stamp)
     or exists (select from tournament_results where started_at=stamp)
     or exists (select from tournament_finances where game_started_at=stamp) loop
    stamp:=stamp+interval '1 millisecond';
  end loop;
  insert into game_runs values(new.tournament_id,stamp);
  update tournament_extras set data=jsonb_set(data,'{settings,sheetsSessionStartedAt}',to_jsonb(stamp))
    where tournament_id=new.tournament_id;
  return new;
end $$;
create trigger verify_game_start before update on public.timer_state for each row execute function public.guard_game_start();

-- A subsequent settings save, delayed start response or retry cannot change the history key.
create function public.keep_game_session() returns trigger language plpgsql set search_path=public as $$
declare stamp timestamptz;
begin
  select started_at into stamp from game_runs where game_id=new.tournament_id;
  if stamp is not null then
    new.data := jsonb_set(new.data,'{settings,sheetsSessionStartedAt}',to_jsonb(stamp));
  end if;
  return new;
end $$;
create trigger keep_session before update on public.tournament_extras for each row execute function public.keep_game_session();

-- Update only the requested keys while holding the row lock. Timer changes must not
-- put back a stale roster when another desk has just seated or eliminated someone.
create function public.patch_game_data(p_game uuid, p_patch jsonb) returns jsonb language plpgsql set search_path=public as $$
declare x jsonb; k text;
begin
  insert into tournament_extras(tournament_id) values(p_game) on conflict do nothing;
  select data into strict x from tournament_extras where tournament_id=p_game for update;
  foreach k in array array['settings','pts','clientBot'] loop
    if p_patch ? k then
      p_patch:=jsonb_set(p_patch,array[k],coalesce(x->k,'{}') || (p_patch->k));
    end if;
  end loop;
  update tournament_extras set data=x || p_patch where tournament_id=p_game returning data into x;
  return x;
end $$;
revoke all on function public.patch_game_data(uuid,jsonb) from public,anon;
grant execute on function public.patch_game_data(uuid,jsonb) to authenticated,service_role;
-- Only expose the spectator fields, with separate grid versions per game.
create function public.get_game_live_state(p_game uuid, p_include_levels boolean default false)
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
  from public.tournaments t
  where (p_game is null and t.poster_id is null) or (t.poster_id=p_game
    and exists(select from tournament_events e where e.id=p_game and e.is_published));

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
    'levelsVersion', tournament_record.id::text || ':' || coalesce(levels_count, 0)::text || ':' || coalesce(levels_stamp::text, ''),
    'blindLevels', levels_json
  );
end;
$$;

revoke all on function public.get_game_live_state(uuid,boolean) from public,anon,authenticated;
grant execute on function public.get_game_live_state(uuid,boolean) to service_role;
create or replace function public.get_client_live_state(p_include_levels boolean default false)
returns jsonb language sql stable security definer set search_path=public as $$
  select public.get_game_live_state(null,p_include_levels);
$$;
revoke all on function public.get_client_live_state(boolean) from public,anon,authenticated;
grant execute on function public.get_client_live_state(boolean) to service_role;
commit;
