begin;
-- Never let a visibility toggle remove the only way back to an occupied desk.
create function public.guard_game_visibility() returns trigger language plpgsql set search_path=public as $$
begin
  if old.game_template_id is not null and old.is_published and not new.is_published then
    perform 1 from timer_state where tournament_id=new.id and status in ('running','break','paused') for update;
    if found or exists(select from tournament_extras where tournament_id=new.id
      and jsonb_array_length(coalesce(data->'players','[]'))>0 for update) then
      raise exception 'Сначала завершите игру и проверьте список игроков' using errcode='PT409';
    end if;
  end if;
  return new;
end $$;
create trigger guard_game_visibility before update of is_published on public.tournament_events
  for each row execute function public.guard_game_visibility();

-- A start sets registration_closes_at even if the value is null. A normal resume,
-- blind change and the Shotout final leave this column out of their update.
create function public.prevent_game_restart() returns trigger language plpgsql set search_path=public as $$
begin
  if old.status in ('running','break','paused') and new.status='running'
    and exists(select from tournaments where poster_id=new.tournament_id) then
    raise exception 'Этот турнир уже начался. Обновите таймер' using errcode='PT409';
  end if;
  return new;
end $$;
create trigger prevent_game_restart before update of registration_closes_at on public.timer_state
  for each row execute function public.prevent_game_restart();

-- Closing the desk must also close both timed and level-based registration on this poster.
create function public.close_game_signup() returns trigger language plpgsql set search_path=public as $$
begin
  if new.poster_id is not null and new.registration_status='closed'
     and old.registration_status is distinct from new.registration_status then
    if not exists(select from timer_state where tournament_id=new.id and status in ('running','paused','break')) then
      raise exception 'Сначала запустите турнир' using errcode='PT409';
    end if;
    update tournament_events set late_entry_finished_at=statement_timestamp()
      where id=new.poster_id and late_entry_finished_at is null;
  end if;
  return new;
end $$;
create trigger close_game_signup after update of registration_status on public.tournaments
  for each row execute function public.close_game_signup();

-- Time-based posters may finish before the advertised late entry deadline.
-- Existing tickets can still be cancelled and accounted for.
create function public.guard_finished_signup() returns trigger language plpgsql set search_path=public as $$
begin
  if new.status in ('signed_up','reserved','waitlist')
     and exists(select from tournament_events where id=new.event_id
       and game_template_id is not null and late_entry_finished_at is not null) then
    raise exception 'Event registration is closed' using errcode='P0001';
  end if;
  return new;
end $$;
create trigger guard_finished_signup before insert or update of status,event_id on public.event_signups
  for each row execute function public.guard_finished_signup();

-- Supabase default grants can include DELETE and TRUNCATE. Keep the singleton in place.
revoke all on public.game_control from authenticated,service_role;
grant select,update on public.game_control to authenticated,service_role;
revoke all on public.game_templates from authenticated,service_role;
grant select,insert,update,delete on public.game_templates to authenticated,service_role;
commit;
