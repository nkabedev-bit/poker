begin;

-- A signup can be reused after cancellation. Only the original booking may answer.
create table public.start_attendance (
  signup_id uuid primary key references public.event_signups(id) on delete cascade,
  game_id uuid not null references public.tournaments(id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  claimed boolean not null default false,
  coming boolean
);
alter table public.start_attendance enable row level security;
revoke all on public.start_attendance from public, anon, authenticated, service_role;
create index start_attendance_game on public.start_attendance(game_id);

create function public.capture_start_attendance() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if new.status in ('finished','not_started') then
    delete from start_attendance where game_id=new.tournament_id;
  elsif new.status='running' and old.status in ('not_started','finished') and new.event_id is not null then
    insert into start_attendance(signup_id,game_id)
      select id,new.tournament_id from event_signups
      where event_id=new.event_id and status in ('signed_up','reserved')
      on conflict do nothing;
  end if;
  return new;
end $$;
create trigger capture_start_attendance after update of status on public.timer_state
  for each row execute function public.capture_start_attendance();

create function public.expire_start_attendance() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  delete from start_attendance where signup_id=old.id;
  return new;
end $$;
create trigger expire_start_attendance after update of status,event_id,user_id on public.event_signups
  for each row when (new.status not in ('signed_up','reserved') or old.user_id is distinct from new.user_id
    or old.event_id is distinct from new.event_id) execute function public.expire_start_attendance();

-- Also check the desk roster: a walk-in can be seated before the signup is updated.
create view public.pending_start_attendance as
select a.*, u.chat_id,u.telegram_id,s.event_id,e.title
from public.start_attendance a
join public.event_signups s on s.id=a.signup_id
join public.client_bot_users u on u.id=s.user_id
join public.tournament_events e on e.id=s.event_id
join public.timer_state t on t.tournament_id=a.game_id and t.event_id=e.id
left join public.tournament_extras x on x.tournament_id=a.game_id
where a.coming is null and t.status in ('running','paused','break')
  and s.status in ('signed_up','reserved') and u.chat_id>0 and u.telegram_id is not null
  and not exists (select from jsonb_array_elements(x.data->'players') p
    where p->>'accountId'=s.user_id::text or p->>'telegramId'=u.telegram_id::text);
revoke all on public.pending_start_attendance from public,anon,authenticated,service_role;

create function public.claim_start_attendance(p_game uuid)
returns table(token uuid,chat_id bigint,title text)
language sql security definer set search_path=public as $$
  update start_attendance a set claimed=true
  from pending_start_attendance p
  where p.game_id=p_game and p.token=a.token and not a.claimed
  returning a.token,p.chat_id,p.title;
$$;

create function public.answer_start_attendance(p_token uuid,p_telegram bigint,p_coming boolean)
returns uuid language plpgsql security definer set search_path=public as $$
declare s event_signups%rowtype;
begin
  select b.* into s from event_signups b join pending_start_attendance p on p.signup_id=b.id
    where p.token=p_token and p.telegram_id=p_telegram and p.claimed for update of b;
  if not found or p_coming is null then return null; end if;
  update start_attendance set coming=p_coming where token=p_token and coming is null;
  if not found then return null; end if;
  if not p_coming then
    -- Keep the other player's place on a shared ticket.
    if s.ticket_type='duo' then
      update event_signups set duo_host_user_id=null,ticket_type='duo'
        where event_id=s.event_id and duo_host_user_id=s.user_id
          and ticket_type='duo_plus_one' and status in ('signed_up','seated','reserved');
    elsif s.ticket_type='duo_plus_one' then
      update event_signups set duo_confirmed_at=null,duo_partner_name=null,duo_partner_user_id=null
        where event_id=s.event_id and user_id=s.duo_host_user_id and duo_partner_user_id=s.user_id;
    end if;
    update event_signups set status='cancelled' where id=s.id;
    if s.status='signed_up' then
      insert into signup_cancellations(user_id,event_id,event_title,event_starts_at)
        select s.user_id,id,title,starts_at from tournament_events where id=s.event_id;
    end if;
  end if;
  return s.event_id;
end $$;
revoke all on function public.claim_start_attendance(uuid), public.answer_start_attendance(uuid,bigint,boolean)
  from public,anon,authenticated;
grant execute on function public.claim_start_attendance(uuid), public.answer_start_attendance(uuid,bigint,boolean)
  to service_role;
commit;
