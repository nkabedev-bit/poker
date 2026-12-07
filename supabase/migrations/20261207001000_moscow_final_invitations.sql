alter table public.event_signups
  add column if not exists entry_price_override integer check (entry_price_override >= 0);

create table public.qualifier_campaigns (
  event_id uuid primary key references public.tournament_events(id) on delete cascade,
  standard_price integer not null check (standard_price > 0),
  reported_at timestamptz,
  report_claimed_at timestamptz
);

create table public.qualifier_invitees (
  event_id uuid not null references public.qualifier_campaigns(event_id) on delete cascade,
  rank integer not null check (rank > 0),
  player_name text not null,
  user_id uuid references public.client_bot_users(id) on delete set null,
  telegram_id bigint,
  chat_id bigint,
  price integer check (price >= 0),
  answer text not null default 'pending' check (answer in ('pending', 'yes', 'no', 'removed')),
  delivered_price integer,
  delivery_failed boolean not null default false,
  delivery_claimed_at timestamptz,
  admin_answer_sent_at timestamptz,
  admin_answer_claimed_at timestamptz,
  primary key (event_id, rank),
  unique (event_id, user_id)
);

alter table public.qualifier_campaigns enable row level security;
alter table public.qualifier_invitees enable row level security;
grant select, insert, update, delete on public.qualifier_campaigns, public.qualifier_invitees to service_role;

-- The caller holds the event row lock. Pending invitations hold a reserved seat and
-- stay in place until the player declines or staff release the reservation.
create function public.refresh_qualifier_seats(p_event uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  candidate public.qualifier_invitees%rowtype;
  paid_price integer;
  assigned_price integer;
  allocated integer := 0;
  manual_seats integer;
begin
  select standard_price into strict paid_price from qualifier_campaigns where event_id = p_event;
  update qualifier_invitees i set answer = 'removed'
  where i.event_id = p_event and i.price is not null and i.user_id is not null
    and i.answer in ('pending', 'yes') and not exists (
      select 1 from event_signups s where s.event_id = p_event and s.user_id = i.user_id
      and s.status in ('reserved', 'signed_up', 'seated')
    );

  select count(*) into manual_seats from event_signups s
  where s.event_id = p_event and s.status in ('reserved', 'signed_up', 'seated')
    and not exists (
      select 1 from qualifier_invitees i where i.event_id = p_event and i.user_id = s.user_id
        and i.answer in ('pending','yes') and (i.price is not null or i.rank <= 18)
    );
  -- Existing invitations take precedence over a new competitor from the reserve.
  for candidate in
    select * from qualifier_invitees where event_id = p_event and answer in ('pending', 'yes')
    order by rank limit greatest(18 - manual_seats, 0)
  loop
    allocated := allocated + 1;
    assigned_price := case when allocated <= 9 then 0 else paid_price end;
    update qualifier_invitees
    set price = assigned_price, delivery_failed = false
    where event_id = p_event and rank = candidate.rank and price is distinct from assigned_price;

    if candidate.user_id is null then continue; end if;
    if candidate.price is not null then
      update event_signups set entry_price_override = assigned_price
      where event_id = p_event and user_id = candidate.user_id and status in ('reserved','signed_up')
        and entry_price_override is distinct from assigned_price;
    else
      -- This reservation sends its own Telegram message. The normal poster notifier
      -- recognizes notified_at and leaves the campaign's two buttons to its sender.
      insert into event_signups (
        event_id, user_id, telegram_id, status, ticket_type, use_pass, notified_at, entry_price_override
      )
      values (p_event, candidate.user_id, candidate.telegram_id, 'reserved', 'regular', 'none', now(), assigned_price)
      on conflict (event_id, user_id) do update set
        status = case when event_signups.status in ('signed_up','seated')
          then event_signups.status else 'reserved' end,
        ticket_type = 'regular', use_pass = 'none', entry_price_override = excluded.entry_price_override,
        waitlist_offer_expires_at = null, waitlist_offered_at = null;
      update event_signups set notified_at = now()
      where event_id = p_event and user_id = candidate.user_id and status = 'reserved';
    end if;
  end loop;
end;
$$;

create function public.seed_qualifier_invites(p_event uuid, p_rankings jsonb)
returns void
language plpgsql
set search_path = public
as $$
declare
  poster public.tournament_events%rowtype;
begin
  select * into strict poster from tournament_events where id = p_event for update;
  if exists (select 1 from qualifier_campaigns where event_id = p_event) then return; end if;
  if not poster.is_published or not poster.invite_only or poster.max_players is distinct from 18
    or coalesce(poster.max_duo_tickets, 0) <> 0 or poster.buy_in <= 0 or poster.starts_at <= now() then
    raise exception 'The qualifier poster must be published with 18 regular seats and a standard price';
  end if;
  insert into qualifier_campaigns (event_id, standard_price) values (p_event, poster.buy_in);
  insert into qualifier_invitees (event_id, rank, player_name, user_id, telegram_id, chat_id)
  select p_event, r.rank, r.player_name, r.user_id, r.telegram_id, r.chat_id
  from jsonb_to_recordset(p_rankings) as r(rank integer, player_name text, user_id uuid, telegram_id bigint, chat_id bigint);
  update qualifier_invitees i set answer = 'yes', admin_answer_sent_at = now()
  from event_signups s where i.event_id = p_event and s.event_id = p_event
    and s.user_id = i.user_id and s.status in ('signed_up','seated');
  perform refresh_qualifier_seats(p_event);
end;
$$;

create function public.answer_qualifier_invite(p_event uuid, p_rank integer, p_telegram bigint, p_accept boolean)
returns text
language plpgsql
set search_path = public
as $$
declare
  invite public.qualifier_invitees%rowtype;
  poster public.tournament_events%rowtype;
begin
  select * into strict poster from tournament_events where id = p_event for update;
  select * into invite from qualifier_invitees where event_id = p_event and rank = p_rank
    and telegram_id = p_telegram and price is not null;
  if not found or invite.user_id is null or invite.answer = 'removed' then return 'invalid'; end if;
  if invite.answer <> 'pending' then return invite.answer; end if;
  if not poster.is_published or not poster.invite_only or now() >= poster.starts_at then return 'closed'; end if;

  update event_signups set status = case when p_accept then 'signed_up' else 'cancelled' end,
    entry_price_override = case when p_accept then entry_price_override end
  where event_id = p_event and user_id = invite.user_id and status = 'reserved'
    and entry_price_override is not null;
  if not found then return 'invalid'; end if;

  update qualifier_invitees set answer = case when p_accept then 'yes' else 'no' end
  where event_id = p_event and rank = p_rank;
  if not p_accept then perform refresh_qualifier_seats(p_event); end if;
  return case when p_accept then 'yes' else 'no' end;
end;
$$;

revoke all on function public.refresh_qualifier_seats(uuid) from public, anon, authenticated;
revoke all on function public.seed_qualifier_invites(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.answer_qualifier_invite(uuid, integer, bigint, boolean) from public, anon, authenticated;
grant execute on function public.refresh_qualifier_seats(uuid),
  public.seed_qualifier_invites(uuid, jsonb), public.answer_qualifier_invite(uuid, integer, bigint, boolean)
  to service_role;

notify pgrst, 'reload schema';
