-- One frozen queue for the December 27 final. No ticket until the player accepts.
create table public.december_invites (
  rank integer primary key check (rank > 0),
  event_id uuid not null references public.tournament_events(id),
  player_name text not null,
  user_id uuid unique references public.client_bot_users(id) on delete set null,
  telegram_id bigint unique,
  chat_id bigint,
  state text not null check (state in ('waiting','pending','yes','no')),
  claimed_at timestamptz,
  sent_at timestamptz,
  delivery_failed boolean not null default false
);
alter table public.december_invites enable row level security;
grant select, update on public.december_invites to service_role;

create function public.seed_december_invites(p_event uuid, p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('december-final-2026', 0));
  if exists (select from december_invites) then return; end if;
  perform from tournament_events where id=p_event and is_published and invite_only
    and max_players=10 and coalesce(max_duo_tickets,0)=0 and starts_at>now()
    and (starts_at at time zone 'Europe/Moscow')::date=date '2026-12-27' for update;
  if not found then raise exception 'Invalid December final'; end if;

  insert into december_invites(rank,event_id,player_name,user_id,telegram_id,chat_id,state)
  select r.rank,p_event,r.player_name,r.user_id,r.telegram_id,r.chat_id,
    case when r.rank>10 then 'waiting'
         when s.status in ('signed_up','seated') then 'yes' else 'pending' end
  from jsonb_to_recordset(p_rows) r(rank integer,player_name text,user_id uuid,telegram_id bigint,chat_id bigint)
  left join event_signups s on s.event_id=p_event and s.user_id=r.user_id;
end $$;

create function public.answer_december_invite(p_rank integer,p_telegram bigint,p_accept boolean)
returns text language plpgsql set search_path = public as $$
declare
  i december_invites%rowtype;
  e tournament_events%rowtype;
  held text;
begin
  select * into e from tournament_events where id=(select event_id from december_invites where rank=p_rank)
    for update;
  select * into i from december_invites where rank=p_rank and telegram_id=p_telegram
    and user_id is not null and state<>'waiting';
  if not found then return 'invalid'; end if;
  if i.state<>'pending' then return i.state; end if;
  if not e.is_published or not e.invite_only or e.max_players is distinct from 10
    or coalesce(e.max_duo_tickets,0)<>0 or now()>=e.starts_at
    or (e.starts_at at time zone 'Europe/Moscow')::date<>date '2026-12-27'
    then return 'closed'; end if;

  select status into held from event_signups where event_id=e.id and user_id=i.user_id for update;
  if held in ('signed_up','seated') then
    p_accept := true;
  elsif p_accept then
    if held is distinct from 'reserved' and (select count(*) from event_signups
      where event_id=e.id and status in ('signed_up','reserved','seated'))>=10 then return 'full'; end if;
    -- The invite-only trigger requires a reservation before confirmation.
    insert into event_signups(event_id,user_id,telegram_id,status,ticket_type,use_pass,notified_at)
    values(e.id,i.user_id,i.telegram_id,'reserved','regular','none',now())
    on conflict(event_id,user_id) do update set status='reserved',ticket_type='regular',
      use_pass='none',waitlist_offer_expires_at=null,waitlist_offered_at=null;
    update event_signups set status='signed_up',notified_at=now()
      where event_id=e.id and user_id=i.user_id;
  else
    update event_signups set status='cancelled'
      where event_id=e.id and user_id=i.user_id and status='reserved';
    update december_invites set state='pending'
      where rank=(select min(rank) from december_invites where state='waiting');
  end if;
  update december_invites set state=case when p_accept then 'yes' else 'no' end
    where rank=p_rank returning state into held;
  return held;
end $$;

revoke all on function public.seed_december_invites(uuid,jsonb), public.answer_december_invite(integer,bigint,boolean)
  from public,anon,authenticated;
grant execute on function public.seed_december_invites(uuid,jsonb), public.answer_december_invite(integer,bigint,boolean)
  to service_role;
notify pgrst, 'reload schema';
