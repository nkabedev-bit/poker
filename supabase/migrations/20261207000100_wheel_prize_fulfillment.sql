alter table public.client_bot_users add column entry_discounts integer not null default 0 check (entry_discounts >= 0);
alter table public.event_signups drop constraint if exists event_signups_use_pass_check;
alter table public.event_signups add constraint event_signups_use_pass_check
  check (use_pass in ('none', 'regular', 'vip', 'discount'));

alter table public.music_track_prizes add column lucky_wheel_draw_id uuid unique
  references public.lucky_wheel_draws(id) on delete set null;

create table public.lucky_wheel_notices (
  draw_id uuid not null references public.lucky_wheel_draws(id) on delete cascade,
  recipient text not null check (recipient in ('player', 'admin')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (draw_id, recipient)
);
alter table public.lucky_wheel_notices enable row level security;
revoke all on public.lucky_wheel_notices from public, anon, authenticated;
grant select, insert, update on public.lucky_wheel_notices to service_role;
create index lucky_wheel_pending_notices_idx on public.lucky_wheel_notices (available_at, draw_id)
  where sent_at is null and attempts < 6;

create function public.fulfill_lucky_wheel_draw()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.account_id is null then return new; end if;
  if new.prize = 'discount' then
    update public.client_bot_users set entry_discounts = entry_discounts + 1 where id = new.account_id;
  elsif new.prize = 'track' then
    insert into public.music_track_prizes (account_id, lucky_wheel_draw_id) values (new.account_id, new.id);
    insert into public.lucky_wheel_notices (draw_id, recipient) values (new.id, 'player');
  elsif new.prize in ('socks', 'shirt', 'hoodie', 'deck') then
    insert into public.lucky_wheel_notices (draw_id, recipient) values (new.id, 'player'), (new.id, 'admin');
  end if;
  return new;
end;
$$;
create trigger lucky_wheel_fulfill_draw after insert on public.lucky_wheel_draws
for each row execute function public.fulfill_lucky_wheel_draw();

create function public.claim_lucky_wheel_notices(p_account uuid default null, p_request uuid default null)
returns table (draw_id uuid, recipient text, attempts integer, account_id uuid, player_name text, prize text)
language sql volatile set search_path = ''
as $$
  with pending as (
    select n.draw_id, n.recipient from public.lucky_wheel_notices n
    join public.lucky_wheel_draws d on d.id = n.draw_id
    left join public.client_bot_users u on u.id = d.account_id
    where n.sent_at is null and n.available_at <= now() and n.attempts < 6
      and (p_account is null or (d.account_id = p_account and d.request_id = p_request))
      and (n.recipient = 'admin' or u.chat_id is not null)
    order by n.available_at, n.draw_id, n.recipient
    limit 20 for update of n skip locked
  ), leased as (
    update public.lucky_wheel_notices n set attempts = n.attempts + 1, available_at = now() + interval '5 minutes'
    from pending p where n.draw_id = p.draw_id and n.recipient = p.recipient
    returning n.draw_id, n.recipient, n.attempts
  )
  select l.draw_id, l.recipient, l.attempts, d.account_id, d.player_name, d.prize
  from leased l join public.lucky_wheel_draws d on d.id = l.draw_id
$$;

-- A music submission spends one unused wheel prize. A Telegram retry reuses
-- the submission ID and leaves the next prize available.
create function public.submit_wheel_music(p_account uuid, p_submission uuid, p_track uuid, p_title text, p_artist text)
returns boolean language plpgsql set search_path = ''
as $$
declare
  prize_id uuid;
begin
  perform 1 from public.client_bot_users where id = p_account for update;
  if not found then return false; end if;
  if exists (select 1 from public.music_track_prizes where submission_id = p_submission and account_id = p_account)
    then return true; end if;
  select id into prize_id from public.music_track_prizes
  where account_id = p_account and lucky_wheel_draw_id is not null and submitted_at is null
  order by created_at, id limit 1 for update;
  if not found then return false; end if;
  update public.music_track_prizes set submission_id = p_submission, submitted_at = now(),
    audio_track_id = p_track, track_title = p_title, track_artist = p_artist where id = prize_id;
  return true;
end;
$$;

create function public.claim_discounted_event_signup(
  p_event_id uuid, p_user_id uuid, p_status text, p_telegram_id bigint
) returns jsonb language plpgsql set search_path = ''
as $$
declare
  saved jsonb;
  event_row public.tournament_events%rowtype;
  account public.client_bot_users%rowtype;
  held integer;
begin
  select * into event_row from public.tournament_events where id = p_event_id for update;
  select * into account from public.client_bot_users where id = p_user_id for update;
  if exists (select 1 from public.event_signups where event_id = p_event_id and user_id = p_user_id and status = 'seated')
    then raise exception 'Event registration is closed'; end if;
  saved := public.claim_event_signup(p_event_id, p_user_id, 'regular', p_status, p_telegram_id, 'none');
  if p_status not in ('signed_up', 'reserved') then return saved; end if;

  if event_row.buy_in = 0 or (event_row.free_entry_for_women and account.gender = 'female') then return saved; end if;
  if event_row.free_pass_excluded then raise exception 'Free pass already held'; end if;

  select count(*) into held
  from public.event_signups s join public.tournament_events e on e.id = s.event_id
  where s.user_id = p_user_id and s.event_id <> p_event_id
    and s.use_pass = 'discount' and s.status in ('signed_up', 'reserved')
    and e.buy_in > 0 and not e.free_pass_excluded
    and (not e.free_entry_for_women or account.gender is distinct from 'female')
    and (coalesce(e.late_entry_until, e.starts_at) >= now()
      or (e.starts_at at time zone 'Europe/Moscow')::date = (now() at time zone 'Europe/Moscow')::date
      or (now() >= e.starts_at and now() < e.starts_at + interval '6 hours'));
  if coalesce(account.entry_discounts, 0) <= held then raise exception 'Free pass already held'; end if;

  update public.event_signups s set use_pass = 'discount'
  where s.event_id = p_event_id and s.user_id = p_user_id returning to_jsonb(s) into saved;
  return saved;
end;
$$;

-- Seat and spend in one transaction so a failed seat or duplicate request
-- cannot lose the discount or change the ticket price on its own.
create function public.seat_discounted_event_player(
  p_tournament_id uuid, p_player jsonb, p_table_number integer, p_tables_count integer,
  p_max_players_per_table integer, p_signup_id uuid
) returns jsonb language plpgsql set search_path = ''
as $$
declare
  signup public.event_signups%rowtype;
  event_row public.tournament_events%rowtype;
  account_gender text;
  roster jsonb;
  seated jsonb;
begin
  select * into signup from public.event_signups where id = p_signup_id;
  select * into event_row from public.tournament_events where id = signup.event_id for update;
  select gender into account_gender from public.client_bot_users where id = signup.user_id for update;
  select * into signup from public.event_signups where id = p_signup_id for update;
  if not found or signup.ticket_type <> 'regular' or (p_player->>'accountId')::uuid is distinct from signup.user_id
    then raise exception 'Discount no longer available'; end if;
  insert into public.tournament_extras (tournament_id, data) values (p_tournament_id, '{}'::jsonb)
    on conflict (tournament_id) do nothing;
  select data->'players' into roster from public.tournament_extras
  where tournament_id = p_tournament_id for update;
  select player into seated from jsonb_array_elements(coalesce(roster, '[]'::jsonb)) as items(player)
    where player->>'accountId' = signup.user_id::text limit 1;
  if found then
    update public.event_signups set status = 'seated', use_pass = case
      when signup.status = 'seated' and seated->>'entryDiscount' = '50' then signup.use_pass else 'none' end
      where id = p_signup_id;
    return seated;
  end if;
  if signup.status not in ('signed_up', 'reserved') or signup.use_pass <> 'discount'
    or event_row.free_pass_excluded or event_row.buy_in = 0
    or (event_row.free_entry_for_women and account_gender = 'female')
    or p_player->>'entryDiscount' is distinct from '50'
    or coalesce((p_player->>'statusGames')::int, 1) = 0
    then raise exception 'Discount no longer available'; end if;

  update public.client_bot_users set entry_discounts = entry_discounts - 1
  where id = signup.user_id and entry_discounts > 0;
  if not found then raise exception 'Discount no longer available'; end if;
  seated := public.append_tournament_player(p_tournament_id, p_player, p_table_number, p_tables_count, p_max_players_per_table);
  if seated is null then raise exception 'Discounted seat could not be saved'; end if;
  update public.event_signups set status = 'seated' where id = p_signup_id;
  return seated;
end;
$$;

revoke execute on function public.fulfill_lucky_wheel_draw(), public.claim_lucky_wheel_notices(uuid, uuid),
  public.submit_wheel_music(uuid, uuid, uuid, text, text), public.claim_discounted_event_signup(uuid, uuid, text, bigint),
  public.seat_discounted_event_player(uuid, jsonb, integer, integer, integer, uuid) from public, anon, authenticated;
grant execute on function public.fulfill_lucky_wheel_draw(), public.claim_lucky_wheel_notices(uuid, uuid),
  public.submit_wheel_music(uuid, uuid, uuid, text, text), public.claim_discounted_event_signup(uuid, uuid, text, bigint),
  public.seat_discounted_event_player(uuid, jsonb, integer, integer, integer, uuid) to service_role;
