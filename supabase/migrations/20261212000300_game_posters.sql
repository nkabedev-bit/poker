begin;
-- For a linked game the event and game share the same UUID. A template id is provenance
-- only. Removing or editing a template never changes the already materialised game.
alter table public.tournament_events add column game_template_id uuid;
alter table public.tournaments add column poster_id uuid unique
  references public.tournament_events(id) on delete restrict check (poster_id=id);

create function public.save_poster_game() returns trigger language plpgsql set search_path=public as $$
declare
  occupied boolean;
begin
  if tg_op='UPDATE' and old.game_template_id is not null then
    if old.game_template_id is distinct from new.game_template_id then
      raise exception 'Нельзя заменить шаблон созданной игры';
    end if;
    if (new.title,new.starts_at,new.buy_in,new.duo_buy_in,new.starting_stack,new.late_entry_stage,new.late_entry_until)
        is not distinct from (old.title,old.starts_at,old.buy_in,old.duo_buy_in,old.starting_stack,old.late_entry_stage,old.late_entry_until)
      then return new; end if;
    select status <> 'not_started' into strict occupied from timer_state where tournament_id=new.id for update;
    if occupied or (select jsonb_array_length(coalesce(data->'players','[]'))>0 from tournament_extras
      where tournament_id=new.id for update) then raise exception 'Игра уже началась или идёт посадка'; end if;
  elsif new.game_template_id is null then
    return new;
  else
    if exists(select from timer_state where event_id=new.id and status <> 'not_started')
      or new.late_entry_finished_at is not null then raise exception 'Игра уже проводилась'; end if;
    insert into tournaments(id, poster_id) values(new.id,new.id);
    insert into timer_state(tournament_id) values(new.id);
    perform apply_game_template(new.id,new.game_template_id);
    update timer_state set event_id=new.id where tournament_id=new.id;
  end if;
  if new.late_entry_stage is not null and
     (select count(*) from blind_levels where tournament_id=new.id and is_break=(new.late_entry_stage like 'break:%'))
     < split_part(new.late_entry_stage,':',2)::int then
    raise exception 'Этап закрытия регистрации отсутствует в блайндах';
  end if;
  update tournaments set name=new.title,starting_stack=coalesce(new.starting_stack,starting_stack) where id=new.id;
  update tournament_extras set data=jsonb_set(data,'{settings}',(data->'settings') ||
    jsonb_strip_nulls(jsonb_build_object('buyIn',new.buy_in,'duoBuyIn',new.duo_buy_in))) where tournament_id=new.id;
  return new;
end $$;
create trigger sync_poster_game after insert or update on public.tournament_events
  for each row execute function public.save_poster_game();

-- Linked posters are never candidates for an unlinked, legacy timer.
create or replace function public.bind_timer_event() returns trigger language plpgsql set search_path=public as $$
declare bound uuid;
begin
  select poster_id into bound from tournaments where id=new.tournament_id;
  if bound is not null then
    new.event_id := bound;
    return new;
  end if;
  if new.status <> 'running' or new.current_level_index <> 0 or new.level_started_at is null then return new; end if;
  select e.id into new.event_id from tournament_events e
  where e.is_published and e.game_template_id is null and e.late_entry_finished_at is null
    and e.starts_at between new.level_started_at - interval '6 hours' and new.level_started_at + interval '6 hours'
    and ((e.starts_at at time zone 'Europe/Moscow')::date = (new.level_started_at at time zone 'Europe/Moscow')::date
      or e.starts_at <= new.level_started_at)
  order by abs(extract(epoch from (e.starts_at - new.level_started_at))), e.starts_at, e.id limit 1;
  if old.event_id is distinct from new.event_id then
    update tournament_events set late_entry_finished_at=statement_timestamp()
      where id=old.event_id and late_entry_finished_at is null;
  end if;
  return new;
end $$;

-- Keep pre-start and live registration estimates on this poster's own blind grid.
create index game_timer_event on public.timer_state(event_id) where event_id is not null;
commit;
