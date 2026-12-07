alter table public.tournament_events
  add column if not exists invite_only boolean not null default false;

create or replace function public.check_invite_only_signup()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  invite_only_event boolean;
begin
  if new.status not in ('reserved', 'signed_up', 'waitlist') then return new; end if;

  if tg_op = 'UPDATE' and old.status = 'waitlist' and new.status = 'waitlist'
    and new.waitlist_offer_expires_at is null then
    return new;
  end if;

  select invite_only into invite_only_event
  from public.tournament_events
  where id = new.event_id
  for share;

  if not coalesce(invite_only_event, false) then return new; end if;

  if new.status = 'reserved' then
    if tg_op = 'UPDATE' then
      if old.status in ('signed_up', 'seated') then
        raise exception 'Event ticket already held' using errcode = 'P0001';
      end if;
      if old.status <> 'reserved' or old.ticket_type <> new.ticket_type then
        new.notified_at := null;
      end if;
    end if;
    return new;
  end if;

  if new.status = 'signed_up' then
    if tg_op = 'UPDATE' and old.event_id = new.event_id and old.user_id = new.user_id
      and old.status in ('reserved', 'signed_up', 'seated') and old.ticket_type = new.ticket_type then
      return new;
    end if;

    -- The booking RPC first runs INSERT triggers even when it will update the held ticket.
    if tg_op = 'INSERT' and exists (
      select 1 from public.event_signups
      where event_id = new.event_id and user_id = new.user_id
        and status in ('reserved', 'signed_up', 'seated') and ticket_type = new.ticket_type
      for update
    ) then
      return new;
    end if;

    -- An issued 1+1 already includes the partner's seat.
    if new.ticket_type = 'duo_plus_one' and exists (
      select 1 from public.event_signups
      where event_id = new.event_id and user_id = new.duo_host_user_id
        and status in ('signed_up', 'seated') and ticket_type = 'duo'
        and duo_partner_user_id = new.user_id
      for share
    ) then
      return new;
    end if;
  end if;

  raise exception 'Event registration is by invitation only' using errcode = 'P0001';
end;
$$;

drop trigger if exists event_signups_check_invite_only on public.event_signups;
create trigger event_signups_check_invite_only
before insert or update of status, ticket_type, event_id, user_id, waitlist_offer_expires_at
on public.event_signups for each row execute function public.check_invite_only_signup();

create or replace function public.release_public_waitlist_holds()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  update public.event_signups
  set waitlist_offer_expires_at = null, waitlist_offered_at = null
  where event_id = new.id and status = 'waitlist' and waitlist_offered_at is not null;

  return new;
end;
$$;

drop trigger if exists tournament_events_close_waitlist on public.tournament_events;
create trigger tournament_events_close_waitlist
after update of invite_only on public.tournament_events for each row
when (not old.invite_only and new.invite_only)
execute function public.release_public_waitlist_holds();

notify pgrst, 'reload schema';
