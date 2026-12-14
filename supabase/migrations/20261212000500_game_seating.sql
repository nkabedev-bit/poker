begin;
-- Only linked games share this index. The old roster remains untouched. Rows for
-- eliminated players retain their identity but release the seat and active locks.
create table public.game_entries (
  game_id uuid not null references public.tournaments(id) on delete cascade,
  player_id text not null,
  account_id text, telegram_id text, nick text,
  active boolean not null, chair text, card text,
  primary key(game_id,player_id),
  unique(game_id,account_id), unique(game_id,telegram_id), unique(game_id,nick)
);
create unique index game_one_account on public.game_entries(account_id) where active;
create unique index game_one_telegram on public.game_entries(telegram_id) where active;
create unique index game_one_nick on public.game_entries(nick) where active;
create unique index game_one_chair on public.game_entries(game_id,chair) where active;
create unique index game_one_card on public.game_entries(card) where active;
alter table public.game_entries enable row level security;
revoke all on public.game_entries from public,anon,authenticated,service_role;

create function public.index_game_players() returns trigger language plpgsql security definer set search_path=public as $$
declare
  roster jsonb := coalesce(new.data->'players','[]');
  previous jsonb := coalesce(old.data->'players','[]');
  e tournament_events%rowtype;
  phase timer_status;
  constraint_name_failed text;
begin
  if roster=previous then return new; end if;
  select * into e from tournament_events where id=new.tournament_id and game_template_id is not null;
  if not found then return new; end if;
  select status into phase from timer_state where tournament_id=new.tournament_id;
  -- New entrants obey late entry. Re-entry and undo keep the original player id.
  if exists(select from jsonb_array_elements(roster) p where p->>'status'='active'
      and not exists(select from jsonb_array_elements(previous) o where o->>'id'=p->>'id')) then
    if not e.is_published or phase='finished' or e.late_entry_finished_at is not null
      or not (event_late_entry_window(e,clock_timestamp())->>'open')::boolean then
      raise exception 'Регистрация в этот турнир закрыта' using errcode='PT409';
    end if;
  end if;
  if phase='finished' and jsonb_array_length(roster)>0 then
    raise exception 'Турнир завершён' using errcode='PT409';
  end if;
  delete from game_entries where game_id=new.tournament_id;
  insert into game_entries(game_id,player_id,account_id,telegram_id,nick,active,chair,card)
  select new.tournament_id,p->>'id',nullif(p->>'accountId',''),nullif(p->>'telegramId',''),
    nullif(regexp_replace(lower(translate(p->>'name','АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ',
      'абвгдеёжзийклмнопрстуфхцчшщъыьэюя')), '[^a-z0-9а-яё]', '', 'g'),''),
    p->>'status'='active', (p->>'table')||'-'||(p->>'seat'), nullif(p->>'cardCode','')
  from jsonb_array_elements(roster) p order by p->>'id';
  return new;
exception when unique_violation then
  get stacked diagnostics constraint_name_failed = constraint_name;
  if constraint_name_failed='game_one_chair' then
    raise exception 'Место уже занято. Обновите рассадку' using errcode='PT409';
  elsif constraint_name_failed='game_one_card' then
    raise exception 'Карта занята в другом турнире' using errcode='PT409';
  elsif constraint_name_failed like 'game_one_%' then
    raise exception 'Игрок уже участвует в другом турнире. Проверьте вылет' using errcode='PT409';
  end if;
  raise exception 'Игрок уже есть в этом турнире. Проверьте список или оформите ре-энтри' using errcode='PT409';
end $$;
create trigger index_game_players after insert or update of data on public.tournament_extras
  for each row execute function public.index_game_players();

-- On transfer, count participation even before the first tournament is archived.
create function public.other_live_games(p_game uuid,p_account text,p_telegram text,p_nick text)
returns int language sql stable security definer set search_path=public as $$
  select count(*)::int from game_entries g where g.game_id<>p_game
    and (g.account_id=p_account or g.telegram_id=p_telegram or g.nick=p_nick)
    and not exists (select from tournament_results r where r.tournament_id=g.game_id);
$$;
revoke all on function public.other_live_games(uuid,text,text,text) from public,anon;
grant execute on function public.other_live_games(uuid,text,text,text) to authenticated, service_role;

create function public.check_game_booking() returns trigger language plpgsql security definer set search_path=public as $$
declare day_of_game date;
begin
  if new.status not in ('signed_up','reserved') then return new; end if;
  if tg_op='UPDATE' and old.status in ('signed_up','reserved') and old.event_id=new.event_id
    and old.user_id=new.user_id then return new; end if;
  select (starts_at at time zone 'Europe/Moscow')::date into day_of_game from tournament_events
    where id=new.event_id and game_template_id is not null;
  if not found or (select allow_double_booking from game_control where singleton) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,321));
  if exists (
    select from event_signups s join tournament_events e on e.id=s.event_id
      join timer_state t on t.tournament_id=e.id
    where s.user_id=new.user_id and s.event_id<>new.event_id and e.game_template_id is not null
      and (e.starts_at at time zone 'Europe/Moscow')::date=day_of_game and t.status<>'finished'
      and (s.status in ('signed_up','reserved') or (s.status='seated' and exists(
        select from game_entries g where g.game_id=e.id and g.account_id=new.user_id::text and g.active)))
  ) then raise exception 'Other game booked' using errcode='PT409'; end if;
  return new;
end $$;
create trigger check_game_booking after insert or update of status,event_id,user_id on public.event_signups
  for each row execute function public.check_game_booking();

create function public.desk_games() returns table(id uuid,title text,starts_at timestamptz,status text,players bigint)
language sql stable set search_path=public as $$
  select e.id,e.title,e.starts_at,t.status::text,(select count(*) from game_entries g where g.game_id=e.id and g.active)
  from tournament_events e join timer_state t on t.tournament_id=e.id
  where e.game_template_id is not null and e.is_published
    and (t.status in ('running','break','paused') or e.starts_at >= now()-interval '24 hours')
  order by (t.status in ('running','break','paused')) desc, e.starts_at, e.id;
$$;
-- game_entries is private; only authenticated staff can see aggregate counts.
alter function public.desk_games() security definer;
revoke all on function public.desk_games() from public,anon;
grant execute on function public.desk_games() to authenticated, service_role;
commit;
