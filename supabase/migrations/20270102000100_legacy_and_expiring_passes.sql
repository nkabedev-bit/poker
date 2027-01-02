-- Legacy & expiring passes system:
--   * All existing balances become legacy passes valid until 2027-03-01 00:00 MSK.
--   * Every new pass is valid for 1 month from grant.
--   * Active new passes are capped at 5 per account; receiving a new pass at cap
--     evicts the oldest (soonest-expiring) active new pass.
--   * Spending always consumes legacy passes first, then soonest-expiring new passes.
--   * Event sign-ups cannot hold a pass that expires before the event starts.

create table if not exists public.player_passes (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.client_bot_users(id) on delete cascade,
  kind text not null check (kind in ('legacy', 'new')),
  source text not null default 'legacy',
  source_id text,
  granted_at timestamptz not null default now(),
  expires_at timestamptz not null,
  status text not null default 'active' check (status in ('active', 'spent', 'revoked', 'evicted')),
  spent_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.player_passes enable row level security;
revoke all on public.player_passes from public, anon, authenticated;
grant select, insert, update, delete on public.player_passes to service_role;

create index if not exists player_passes_account_active_idx
  on public.player_passes (account_id, kind, expires_at)
  where status = 'active';

create index if not exists player_passes_source_idx
  on public.player_passes (account_id, source, source_id)
  where status = 'active' and source_id is not null;

create or replace function public.legacy_pass_expiration()
returns timestamptz
language sql
immutable
as $$
  select timestamptz '2027-03-01 00:00:00+03'
$$;

create or replace function public.new_pass_max_balance()
returns integer
language sql
immutable
as $$
  select 5
$$;

-- Backfill all existing balances into legacy passes (idempotent: only accounts
-- with no player_passes rows yet are backfilled).
insert into public.player_passes (account_id, kind, source, granted_at, expires_at, status)
select u.id, 'legacy', 'legacy', now(), public.legacy_pass_expiration(), 'active'
from public.client_bot_users u
cross join lateral generate_series(1, greatest(0, coalesce(u.free_entries, 0))) as gs(n)
where coalesce(u.free_entries, 0) > 0
  and not exists (
    select 1 from public.player_passes pp where pp.account_id = u.id
  );

create or replace function public.sync_account_free_entries(
  p_account_id uuid,
  p_now timestamptz default now()
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  active_count integer;
begin
  select count(*)::integer into active_count
  from public.player_passes
  where account_id = p_account_id
    and status = 'active'
    and expires_at > p_now;

  update public.client_bot_users
  set free_entries = active_count
  where id = p_account_id;

  return active_count;
end;
$$;

revoke all on function public.sync_account_free_entries(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.sync_account_free_entries(uuid, timestamptz) to service_role;

-- Grants p_count new passes (1 month TTL), enforcing the cap of 5 active new passes
-- by evicting the soonest-expiring active new passes when the cap is exceeded.
create or replace function public.grant_new_passes(
  p_account_id uuid,
  p_count integer,
  p_source text default 'other',
  p_source_id text default null,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  max_new integer := public.new_pass_max_balance();
  pass_expires timestamptz := p_now + interval '1 month';
  before_legacy integer;
  before_new integer;
  before_total integer;
  after_legacy integer;
  after_new integer;
  after_total integer;
  insert_count integer;
  excess integer;
  evicted_count integer := 0;
begin
  perform 1 from public.client_bot_users where id = p_account_id for update;
  if not found then
    return null;
  end if;

  select
    count(*) filter (where kind = 'legacy')::integer,
    count(*) filter (where kind = 'new')::integer
  into before_legacy, before_new
  from public.player_passes
  where account_id = p_account_id
    and status = 'active'
    and expires_at > p_now;

  before_total := before_legacy + before_new;

  if coalesce(p_count, 0) > 0 then
    insert_count := least(p_count, max_new);
    insert into public.player_passes (account_id, kind, source, source_id, granted_at, expires_at, status)
    select p_account_id, 'new', coalesce(nullif(p_source, ''), 'other'), p_source_id, p_now, pass_expires, 'active'
    from generate_series(1, insert_count);

    -- Total active new passes now equals before_new + insert_count.
    -- Evict the oldest (soonest-expiring) active new passes beyond max_new.
    excess := greatest(0, (before_new + insert_count) - max_new);
    if excess > 0 then
      with victims as (
        select id
        from public.player_passes
        where account_id = p_account_id
          and kind = 'new'
          and status = 'active'
          and expires_at > p_now
        order by expires_at asc, granted_at asc, id asc
        limit excess
      )
      update public.player_passes pp
      set status = 'evicted', spent_at = p_now
      from victims v
      where pp.id = v.id;

      get diagnostics evicted_count = row_count;
    end if;

    -- If more than max_new passes were requested in a single grant, count the
    -- skipped overflow as evicted too so callers know the cap was hit.
    if p_count > max_new then
      evicted_count := evicted_count + (p_count - max_new);
    end if;
  end if;

  after_total := public.sync_account_free_entries(p_account_id, p_now);

  select
    count(*) filter (where kind = 'legacy')::integer,
    count(*) filter (where kind = 'new')::integer
  into after_legacy, after_new
  from public.player_passes
  where account_id = p_account_id
    and status = 'active'
    and expires_at > p_now;

  return jsonb_build_object(
    'before', before_total,
    'after', after_total,
    'legacyBefore', before_legacy,
    'legacyAfter', after_legacy,
    'newBefore', before_new,
    'newAfter', after_new,
    'granted', greatest(0, coalesce(p_count, 0)),
    'evicted', evicted_count,
    'capped', evicted_count > 0,
    'expiresAt', pass_expires
  );
end;
$$;

revoke all on function public.grant_new_passes(uuid, integer, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.grant_new_passes(uuid, integer, text, text, timestamptz) to service_role;

-- Consumes up to p_count active passes.
-- Default order (p_prefer_new = false): legacy passes first, then soonest-expiring new passes.
-- Undo order (p_prefer_new = true): most recently granted new passes first, then legacy.
create or replace function public.consume_player_passes(
  p_account_id uuid,
  p_count integer,
  p_status text default 'spent',
  p_now timestamptz default now(),
  p_prefer_new boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_legacy integer;
  before_new integer;
  before_total integer;
  after_legacy integer;
  after_new integer;
  after_total integer;
  consumed_count integer := 0;
  next_status text := case when p_status in ('spent', 'revoked') then p_status else 'spent' end;
begin
  perform 1 from public.client_bot_users where id = p_account_id for update;
  if not found then
    return null;
  end if;

  select
    count(*) filter (where kind = 'legacy')::integer,
    count(*) filter (where kind = 'new')::integer
  into before_legacy, before_new
  from public.player_passes
  where account_id = p_account_id
    and status = 'active'
    and expires_at > p_now;

  before_total := before_legacy + before_new;

  if coalesce(p_count, 0) > 0 then
    if p_prefer_new then
      with picked as (
        select id
        from public.player_passes
        where account_id = p_account_id
          and status = 'active'
          and expires_at > p_now
        order by (kind = 'new') desc, granted_at desc, expires_at desc, id desc
        limit p_count
      )
      update public.player_passes pp
      set status = next_status, spent_at = p_now
      from picked p
      where pp.id = p.id;
    else
      with picked as (
        select id
        from public.player_passes
        where account_id = p_account_id
          and status = 'active'
          and expires_at > p_now
        order by (kind = 'legacy') desc, expires_at asc, granted_at asc, id asc
        limit p_count
      )
      update public.player_passes pp
      set status = next_status, spent_at = p_now
      from picked p
      where pp.id = p.id;
    end if;

    get diagnostics consumed_count = row_count;
  end if;

  after_total := public.sync_account_free_entries(p_account_id, p_now);

  select
    count(*) filter (where kind = 'legacy')::integer,
    count(*) filter (where kind = 'new')::integer
  into after_legacy, after_new
  from public.player_passes
  where account_id = p_account_id
    and status = 'active'
    and expires_at > p_now;

  return jsonb_build_object(
    'before', before_total,
    'after', after_total,
    'legacyBefore', before_legacy,
    'legacyAfter', after_legacy,
    'newBefore', before_new,
    'newAfter', after_new,
    'consumed', consumed_count,
    'evicted', 0,
    'capped', false
  );
end;
$$;

revoke all on function public.consume_player_passes(uuid, integer, text, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.consume_player_passes(uuid, integer, text, timestamptz, boolean) to service_role;

-- Replace adjust_free_entries to route through player_passes (grant / consume).
drop function if exists public.adjust_free_entries(integer, uuid, bigint);

create or replace function public.adjust_free_entries(
  p_delta integer,
  p_account_id uuid default null,
  p_telegram_id bigint default null,
  p_source text default 'other',
  p_prefer_new boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_id uuid;
begin
  if p_account_id is not null then
    select id into target_id from public.client_bot_users where id = p_account_id for update;
  elsif p_telegram_id is not null then
    select id into target_id from public.client_bot_users where telegram_id = p_telegram_id for update;
  else
    return null;
  end if;

  if target_id is null then
    return null;
  end if;

  if p_delta > 0 then
    return public.grant_new_passes(target_id, p_delta, p_source, null, now());
  elsif p_delta < 0 then
    return public.consume_player_passes(
      target_id,
      -p_delta,
      case when p_source = 'seat' then 'spent' else 'revoked' end,
      now(),
      p_prefer_new
    );
  else
    return public.consume_player_passes(target_id, 0, 'spent', now(), false);
  end if;
end;
$$;

revoke all on function public.adjust_free_entries(integer, uuid, bigint, text, boolean) from public, anon, authenticated;
grant execute on function public.adjust_free_entries(integer, uuid, bigint, text, boolean) to service_role;

-- Keep legacy 4-arg VIP overload pointing at the updated adjust_free_entries.
create or replace function public.adjust_free_entries(
  p_vip boolean,
  p_delta integer,
  p_account_id uuid default null,
  p_telegram_id bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.adjust_free_entries(
    p_delta => case when p_vip then p_delta * 2 else p_delta end,
    p_account_id => p_account_id,
    p_telegram_id => p_telegram_id,
    p_source => 'other',
    p_prefer_new => false
  );
end;
$$;

revoke all on function public.adjust_free_entries(boolean, integer, uuid, bigint) from public, anon, authenticated;
grant execute on function public.adjust_free_entries(boolean, integer, uuid, bigint) to service_role;

-- Update claim_event_signup to enforce expiration-aware EDF pass matching under lock.
create or replace function public.claim_event_signup(
  p_event_id uuid,
  p_user_id uuid,
  p_ticket_type text,
  p_status text,
  p_telegram_id bigint default null,
  p_use_pass text default 'none',
  p_duo_partner_name text default null,
  p_duo_partner_user_id uuid default null,
  p_duo_invite_token text default null,
  p_duo_confirmed_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  event_row public.tournament_events%rowtype;
  taken integer;
  seat_limit integer;
  player_gender text;
  saved public.event_signups%rowtype;
  now_ts timestamptz := now();
  target_req timestamptz;
  pass_expirations timestamptz[];
  event_deadlines timestamptz[];
  pass_idx integer := 1;
  pass_count integer;
  req_ts timestamptz;
  has_valid_for_target boolean;
begin
  if p_ticket_type not in ('regular', 'duo', 'duo_plus_one') then
    raise exception 'Unknown ticket type: %', p_ticket_type using errcode = 'P0001';
  end if;

  if coalesce(p_use_pass, 'none') not in ('none', 'regular') then
    raise exception 'Unknown free pass: %', p_use_pass using errcode = 'P0001';
  end if;

  select * into event_row
  from public.tournament_events
  where id = p_event_id
  for update;

  if not found then
    raise exception 'Event not found' using errcode = 'P0002';
  end if;

  if p_status <> 'waitlist' and p_ticket_type <> 'duo_plus_one' then
    select count(*) into taken
    from public.event_signups
    where event_id = p_event_id
      and user_id <> p_user_id
      and ticket_type = p_ticket_type
      and (
        status in ('signed_up', 'seated', 'reserved')
        or (status = 'waitlist' and waitlist_offer_expires_at > now_ts)
      );

    seat_limit := case p_ticket_type
      when 'duo' then coalesce(event_row.max_duo_tickets, 0)
      else event_row.max_players
    end;

    if seat_limit is not null and taken >= seat_limit then
      raise exception 'Event is full' using errcode = 'P0001';
    end if;
  end if;

  if coalesce(p_use_pass, 'none') = 'regular' and p_status in ('signed_up', 'reserved') then
    select gender
    into player_gender
    from public.client_bot_users
    where id = p_user_id
    for update;

    if event_row.buy_in = 0 or (event_row.free_entry_for_women and player_gender = 'female') then
      p_use_pass := 'none';
    else
      target_req := greatest(event_row.starts_at, now_ts);

      select coalesce(array_agg(expires_at order by expires_at asc), array[]::timestamptz[])
      into pass_expirations
      from public.player_passes
      where account_id = p_user_id
        and status = 'active'
        and expires_at > now_ts;

      pass_count := coalesce(array_length(pass_expirations, 1), 0);

      select exists (
        select 1 from unnest(pass_expirations) as exp where exp > target_req
      ) into has_valid_for_target;

      if pass_count > 0 and not has_valid_for_target then
        raise exception 'Free pass expired for event' using errcode = 'P0001';
      end if;

      select coalesce(array_agg(req order by req asc), array[]::timestamptz[])
      into event_deadlines
      from (
        select greatest(e.starts_at, now_ts) as req
        from public.event_signups s
        join public.tournament_events e on e.id = s.event_id
        where s.user_id = p_user_id
          and s.event_id <> p_event_id
          and s.use_pass = 'regular'
          and s.status in ('signed_up', 'reserved')
          and e.buy_in > 0
          and (not e.free_entry_for_women or player_gender is distinct from 'female')
          and (
            coalesce(e.late_entry_until, e.starts_at) >= now_ts
            or (e.starts_at at time zone 'Europe/Moscow')::date
              = (now_ts at time zone 'Europe/Moscow')::date
            or (now_ts >= e.starts_at and now_ts < e.starts_at + interval '6 hours')
          )
        union all
        select target_req as req
      ) all_events;

      -- Earliest-deadline-first greedy matching: optimal for interval prefix deadlines.
      foreach req_ts in array event_deadlines loop
        while pass_idx <= pass_count and pass_expirations[pass_idx] <= req_ts loop
          pass_idx := pass_idx + 1;
        end loop;
        if pass_idx > pass_count then
          raise exception 'Free pass already held' using errcode = 'P0001';
        end if;
        pass_idx := pass_idx + 1;
      end loop;
    end if;
  end if;

  insert into public.event_signups as s (
    event_id, user_id, telegram_id, ticket_type, status, use_pass,
    duo_partner_name, duo_partner_user_id, duo_invite_token, duo_confirmed_at,
    waitlist_offer_expires_at, waitlist_offered_at
  )
  values (
    p_event_id, p_user_id, p_telegram_id, p_ticket_type, p_status, coalesce(p_use_pass, 'none'),
    p_duo_partner_name, p_duo_partner_user_id, p_duo_invite_token, p_duo_confirmed_at,
    null, null
  )
  on conflict (event_id, user_id) do update
  set telegram_id = excluded.telegram_id,
      ticket_type = excluded.ticket_type,
      status = excluded.status,
      use_pass = excluded.use_pass,
      duo_partner_name = excluded.duo_partner_name,
      duo_partner_user_id = excluded.duo_partner_user_id,
      duo_invite_token = excluded.duo_invite_token,
      duo_confirmed_at = excluded.duo_confirmed_at,
      waitlist_offer_expires_at = null,
      waitlist_offered_at = null
  returning * into saved;

  return to_jsonb(saved);
end;
$$;

-- Update spin_lucky_wheel (preserving 5-prediction pity win & novice discount boost)
-- to grant a 1-month new pass (capped at 5 with oldest eviction) and return passGrant metadata.
create or replace function public.spin_lucky_wheel(p_account uuid, p_request uuid, p_roll integer)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  drawn_at timestamptz;
  selected_prize text;
  player_name_at_draw text;
  monthly_cap integer;
  is_novice boolean;
  prediction_streak integer;
  prize_lock text;
  pass_grant jsonb := null;
begin
  if p_roll is null or p_roll < 0 or p_roll >= 10000 or p_request is null then
    raise exception 'Invalid wheel draw';
  end if;

  select display_name into player_name_at_draw from public.client_bot_users where id = p_account for update;
  if not found then return jsonb_build_object('error', 'account'); end if;

  select prize into selected_prize from public.lucky_wheel_draws
  where account_id = p_account and request_id = p_request;
  if found then
    return jsonb_build_object('prize', selected_prize, 'spins', public.lucky_wheel_balance(p_account));
  end if;

  drawn_at := clock_timestamp();
  if drawn_at < public.battle_pass_launch() then return jsonb_build_object('error', 'closed'); end if;
  if public.lucky_wheel_balance(p_account) = 0 then return jsonb_build_object('error', 'no_spins'); end if;

  delete from public.lucky_wheel_pending_passes where account_id = p_account;
  if found then
    selected_prize := 'pass';
    perform pg_advisory_xact_lock(hashtext('lucky-wheel-prize'), hashtext(selected_prize));
    drawn_at := clock_timestamp();
  elsif exists (select 1 from public.lucky_wheel_pending_predictions where account_id = p_account) then
    delete from public.lucky_wheel_pending_predictions
    where account_id = p_account and position = (
      select min(position) from public.lucky_wheel_pending_predictions where account_id = p_account
    );
    selected_prize := 'joke';
  else
    is_novice := public.lucky_wheel_player_games(p_account) < 5;
    prediction_streak := public.lucky_wheel_prediction_streak(p_account);

    if prediction_streak >= 5 then
      for prize_lock in
        select r.prize from public.lucky_wheel_prize_rules() r
        where r.monthly_cap is not null
        order by r.prize
      loop
        perform pg_advisory_xact_lock(hashtext('lucky-wheel-prize'), hashtext(prize_lock));
      end loop;
      drawn_at := clock_timestamp();

      with stock as (
        select s.prize, s.available_now
        from public.lucky_wheel_prize_stock((drawn_at at time zone 'Europe/Moscow')::date, drawn_at) s
      ), eligible as (
        select w.sort_order, w.weight, w.prize
        from public.lucky_wheel_prize_weights(is_novice) w
        left join stock s on s.prize = w.prize
        where w.prize not in ('joke', 'repeat')
          and (w.monthly_cap is null or coalesce(s.available_now, 0) > 0)
          and (
            w.prize <> 'plate'
            or not exists (
              select 1 from public.lucky_wheel_plate_expirations(array[p_account], drawn_at)
            )
          )
      ), weighted as (
        select
          e.sort_order,
          e.prize,
          sum(e.weight) over (order by e.sort_order)::integer as cum_weight,
          sum(e.weight) over ()::integer as total_weight
        from eligible e
      )
      select w.prize into selected_prize
      from weighted w
      where (p_roll * w.total_weight) / 10000 < w.cum_weight
      order by w.sort_order
      limit 1;
    else
      select p.prize, p.monthly_cap into selected_prize, monthly_cap
      from public.lucky_wheel_prize_weights(is_novice) p
      where p_roll < p.upper_bound
      order by p.upper_bound
      limit 1;

      if monthly_cap is not null then
        perform pg_advisory_xact_lock(hashtext('lucky-wheel-prize'), hashtext(selected_prize));
        drawn_at := clock_timestamp();
        if not exists (
          select 1 from public.lucky_wheel_prize_stock((drawn_at at time zone 'Europe/Moscow')::date, drawn_at) s
          where s.prize = selected_prize and s.available_now > 0
        ) then
          selected_prize := 'joke';
        end if;
      elsif selected_prize = 'plate' and exists (
        select 1 from public.lucky_wheel_plate_expirations(array[p_account], drawn_at)
      ) then
        selected_prize := 'joke';
      elsif selected_prize = 'repeat' and (
        select count(*) from (
          select prize from public.lucky_wheel_draws
          where account_id = p_account order by created_at desc, id desc limit 2
        ) recent where prize = 'repeat'
      ) >= 2 then
        selected_prize := 'joke';
      end if;
    end if;
  end if;

  insert into public.lucky_wheel_draws (account_id, player_name, request_id, prize, created_at)
  values (p_account, player_name_at_draw, p_request, selected_prize, drawn_at);

  if selected_prize = 'pass' then
    pass_grant := public.grant_new_passes(p_account, 1, 'wheel', p_request::text, drawn_at);
  end if;

  return jsonb_build_object(
    'prize', selected_prize,
    'spins', public.lucky_wheel_balance(p_account)
  ) || case
    when pass_grant is not null then jsonb_build_object('passGrant', pass_grant)
    else '{}'::jsonb
  end;
end;
$$;

-- Update award_battle_pass_rewards to grant 1-month new passes (capped at 5).
create or replace function public.award_battle_pass_rewards()
returns void language plpgsql set search_path = ''
as $$
declare
  current_week timestamptz := public.battle_pass_week(now());
  open_season uuid;
  rec record;
begin
  if now() < public.battle_pass_launch() then return; end if;

  perform pg_advisory_xact_lock(hashtext('battle-pass-rewards'), 0);
  select id into open_season from public.seasons where status = 'open' and not parallel for share;

  for rec in
    with awarded as (
      insert into public.battle_pass_rewards (account_id, week_start, milestone, season_id, player_name, telegram_id)
      select p.account_id, weeks.week_start, targets.milestone,
        case when targets.milestone = 6 then open_season end, p.player_name, p.telegram_id
      from (values (current_week), (current_week - interval '168 hours')) as weeks(week_start)
      cross join lateral public.battle_pass_progress(weeks.week_start) p
      cross join (values (3), (6), (9)) as targets(milestone)
      where cardinality(p.tasks) >= targets.milestone
        and (targets.milestone <> 6 or open_season is not null)
      on conflict do nothing
      returning account_id, milestone
    )
    select account_id, 2 * count(*)::integer as amount
    from awarded where milestone = 9
    group by account_id
  loop
    perform public.grant_new_passes(rec.account_id, rec.amount, 'battle_pass', null, now());
  end loop;
end;
$$;

-- Update credit_guest_passes to grant new 1-month passes on registration.
create or replace function public.credit_guest_passes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  recipient uuid;
  awarded integer;
begin
  if coalesce(new.nickname_key, '') = '' then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('guest-pass:' || new.nickname_key, 0));
  select u.id into recipient from public.client_bot_users u
    where u.nickname_key = new.nickname_key and u.profile_submitted_at is not null
      and not exists (select 1 from public.client_bot_users other_user
        where other_user.nickname_key = new.nickname_key and other_user.id <> u.id)
    for update;
  if recipient is null then return new; end if;

  update public.guest_passes set credited_to = recipient, credited_at = now()
    where nickname_key = new.nickname_key and credited_to is null;
  get diagnostics awarded = row_count;
  if awarded > 0 then
    perform public.grant_new_passes(recipient, awarded, 'guest', null, now());
  end if;
  return new;
end $$;

-- Update revoke_guest_mystery_passes to consume from player_passes (preferring new passes).
create or replace function public.revoke_guest_mystery_passes(prize_id text)
returns void language plpgsql set search_path = '' as $$
declare
  recipient uuid;
  consumed_result jsonb;
begin
  for recipient in delete from public.guest_passes
    where source = 'mystery' and starts_with(source_id, prize_id || ':')
    returning credited_to
  loop
    if recipient is not null then
      consumed_result := public.consume_player_passes(recipient, 1, 'revoked', now(), true);
      if coalesce((consumed_result->>'consumed')::int, 0) < 1 then
        raise exception 'Проходка уже использована. Сначала верните её на баланс игрока.' using errcode='PT409';
      end if;
    end if;
  end loop;
end $$;

-- Update record_screen_elimination and undo_screen_elimination to use player_passes.
create or replace function public.record_screen_elimination(
  tid uuid, victim uuid, winners jsonb, reentry boolean, doubled boolean, request_id text, admin_id bigint
) returns jsonb language plpgsql set search_path = '' as $$
declare
  snapshot jsonb;
  deck jsonb;
  session_start text;
  bb integer;
  victim_name text;
  used jsonb;
  k jsonb;
  seated jsonb;
  win jsonb;
  chips integer;
  pts integer;
  total_pts integer := 0;
  pass_account uuid;
  paid jsonb := '[]'::jsonb;
  result jsonb;
  entry public.bounty_log;
begin
  if coalesce(trim(request_id), '') = '' or winners is null or jsonb_typeof(winners) <> 'array'
    or jsonb_array_length(winners) = 0 or (doubled and not reentry) then
    raise exception 'Неверные данные вылета' using errcode='PT400';
  end if;
  perform 1 from public.timer_state where tournament_id = tid and status in ('running','paused','break') for update;
  if not found then raise exception 'Турнир уже завершён' using errcode='PT409'; end if;
  select data into snapshot from public.tournament_extras where tournament_id = tid for update;
  select * into entry from public.bounty_log where tournament_id = tid and client_request_id = request_id;
  if found then
    return jsonb_build_object('players',entry.players_after,'finishPlace',entry.finish_place,
      'elimination',to_jsonb(entry));
  end if;

  session_start := snapshot #>> '{settings,sheetsSessionStartedAt}';
  if session_start is null or snapshot #>> '{settings,mysteryBountyMode}' <> 'screen' then
    raise exception 'Экранный Mystery Bounty не включён' using errcode='PT409';
  end if;
  deck := snapshot #> '{settings,mysteryScreenPrizes}';
  if deck is null or jsonb_typeof(deck) <> 'array' or jsonb_array_length(deck) = 0 then
    raise exception 'Список призов пуст' using errcode='PT409';
  end if;
  select p->>'name' into victim_name from jsonb_array_elements(snapshot->'players') p
    where p->>'id' = victim::text and p->>'status' = 'active';
  if not found then raise exception 'Игрок уже выбыл' using errcode='PT409'; end if;
  select (l->>'bigBlind')::int into bb from public.timer_state t,
    jsonb_array_elements(t.levels) with ordinality as x(l, ord)
    where t.tournament_id = tid and ord = t.current_level_index + 1;

  select coalesce(jsonb_object_agg(card_id, cnt), '{}'::jsonb) into used from (
    select k2 #>> '{screenCard,id}' as card_id, count(*) as cnt
    from public.bounty_log b, jsonb_array_elements(b.killers) k2
    where b.tournament_id = tid and not b.cancelled
      and k2 #>> '{screenCard,session}' = session_start
    group by 1
  ) q;

  for k in select value from jsonb_array_elements(winners) loop
    select p into seated from jsonb_array_elements(snapshot->'players') p
      where p->>'id' = k->>'id' and p->>'status' = 'active' and p->>'id' <> victim::text;
    if not found then raise exception 'Победитель уже не в игре' using errcode='PT409'; end if;
    if exists (select 1 from jsonb_array_elements(paid) prev where prev->>'id' = k->>'id') then
      raise exception 'Один и тот же игрок выбран дважды' using errcode='PT400';
    end if;
    select r into win from jsonb_array_elements(deck) r
      where (r->>'weight')::int > 0 and (r->>'limit' is null or
        coalesce((used->>(r->>'id'))::int,0) < (r->>'limit')::int)
      order by -ln(1-random()) / nullif((r->>'weight')::int,0) limit 1;
    if not found then
      raise exception 'Не хватает призов. Увеличьте лимиты или переключитесь на физическую колоду.' using errcode='PT409';
    end if;
    used := used || jsonb_build_object(win->>'id',coalesce((used->>(win->>'id'))::int,0)+1);
    if win->>'kind' = 'bigBlinds' and coalesce(bb,0) <= 0 then
      raise exception 'Не задан большой блайнд' using errcode='PT409';
    end if;
    chips := case when win->>'kind' = 'bigBlinds' then bb * (win->>'amount')::int else 0 end;
    pts := case when win->>'kind' = 'points' then (win->>'amount')::int else 0 end;
    total_pts := total_pts + pts;
    pass_account := null;
    if win->>'kind' = 'pass' then
      select id into pass_account
      from public.client_bot_users
      where case when seated->>'accountId' is not null then id = (seated->>'accountId')::uuid
                 else telegram_id = (seated->>'telegramId')::bigint end
      for update;

      if pass_account is not null then
        perform public.grant_new_passes(pass_account, (win->>'amount')::int, 'mystery', request_id, now());
      end if;
    end if;
    paid := paid || jsonb_build_object('id',k->>'id','name',seated->>'name',
      'share',1::numeric / jsonb_array_length(winners),
      'bountyChips',chips,'mysteryPoints',pts,'prizeLabel',win->>'label',
      'screenCard',(win - 'weight' - 'limit') || jsonb_build_object('session',session_start,'passAccountId',pass_account));
  end loop;

  if snapshot #>> '{settings,tournamentFormat}' = 'shotout' then
    result := public.record_shotout_elimination(tid,victim::text,paid,0,total_pts,reentry,true,doubled,false);
  else
    result := public.record_player_elimination(tid,victim::text,paid,0,total_pts,reentry,true,doubled,false);
  end if;
  insert into public.bounty_log(tournament_id,eliminated_id,eliminated_name,finish_place,
    bounty_split,client_request_id,killers,mystery_bounty_points,players_before,players_after,
    recorded_by,uses_reentry,reentry_double)
  values(tid,victim,victim_name,(result->>'finishPlace')::int,jsonb_array_length(paid)>1,
    request_id,paid,total_pts,snapshot->'players',result->'players',admin_id,reentry,doubled)
  returning * into entry;
  return result || jsonb_build_object('elimination',to_jsonb(entry));
end $$;

create or replace function public.undo_screen_elimination(tid uuid, log_id uuid, restore_mode text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  entry public.bounty_log;
  snapshot jsonb;
  roster jsonb;
  card jsonb;
  replay jsonb;
  shotout boolean;
  consumed_result jsonb;
  needed integer;
begin
  perform 1 from public.timer_state where tournament_id = tid and status in ('running','paused','break') for update;
  if not found then raise exception 'Турнир уже завершён' using errcode='PT409'; end if;
  select data into snapshot from public.tournament_extras where tournament_id = tid for update;
  select * into entry from public.bounty_log
    where id = log_id and tournament_id = tid and not cancelled for update;
  if not found or entry.killers #>> '{0,screenCard,session}' is null
    or entry.killers #>> '{0,screenCard,session}' is distinct from snapshot #>> '{settings,sheetsSessionStartedAt}'
    or restore_mode not in ('none','single','double')
    or not exists(select from jsonb_array_elements(snapshot->'players') p
      where p->>'id'=entry.eliminated_id::text and (entry.uses_reentry or p->>'status'='eliminated')) then
    raise exception 'Проверьте статус игрока и турнир. Возможно, вылет уже отменён.' using errcode='PT409';
  end if;
  shotout := snapshot #>> '{settings,tournamentFormat}' = 'shotout';
  if shotout then
    roster := public.cancel_shotout_elimination(tid,entry.eliminated_id::text,entry.finish_place,
      entry.killers,entry.mystery_bounty_points,entry.uses_reentry,null,entry.reentry_double,false,0);
  else
    roster := public.cancel_player_elimination(tid,entry.eliminated_id::text,entry.finish_place,
      entry.killers,entry.mystery_bounty_points,entry.uses_reentry,null,entry.reentry_double,false,0);
  end if;
  if restore_mode = 'none' then
    for card in select k->'screenCard' from jsonb_array_elements(entry.killers) k
      where k #>> '{screenCard,passAccountId}' is not null loop
      needed := (card->>'amount')::int;
      consumed_result := public.consume_player_passes(
        (card->>'passAccountId')::uuid, needed, 'revoked', now(), true
      );
      if coalesce((consumed_result->>'consumed')::int, 0) < needed then
        raise exception 'Проходка уже использована. Сначала верните её на баланс игрока.' using errcode='PT409';
      end if;
    end loop;
    delete from public.bounty_log where id = log_id;
    return roster;
  end if;
  if entry.uses_reentry then raise exception 'Ре-энтри уже оформлен' using errcode='PT409'; end if;
  if shotout then
    replay := public.record_shotout_elimination(tid,entry.eliminated_id::text,entry.killers,0,
      entry.mystery_bounty_points,true,true,restore_mode='double',false);
  else
    replay := public.record_player_elimination(tid,entry.eliminated_id::text,entry.killers,0,
      entry.mystery_bounty_points,true,true,restore_mode='double',false);
  end if;
  update public.bounty_log set uses_reentry = true, reentry_double = restore_mode='double',
    finish_place = null, players_before = roster, players_after = replay->'players' where id = log_id;
  return replay->'players';
end $$;

-- Update record_tournament_player_pass_payment to spend/refund via player_passes (legacy first).
create or replace function public.record_tournament_player_pass_payment(
  p_tournament_id uuid,
  p_player_id text,
  p_paid boolean,
  p_payment_method text default null,
  p_settling boolean default false,
  p_spend_pass boolean default false,
  p_refund_pass boolean default false,
  p_account_id uuid default null,
  p_event_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  extras_data jsonb;
  roster_path text[];
  players_list jsonb;
  player_index integer;
  updated_player jsonb;
  player_gender text;
  refund_account uuid;
  now_ts timestamptz := now();
  pass_expirations timestamptz[];
  event_deadlines timestamptz[];
  pass_idx integer := 1;
  pass_count integer;
  req_ts timestamptz;
  restored_id uuid;
begin
  if p_paid is null then
    raise exception 'Invalid payment state' using errcode = '22023';
  end if;

  if p_payment_method is not null and p_payment_method not in ('transfer', 'card', 'cash') then
    raise exception 'Invalid payment method' using errcode = '22023';
  end if;

  if not p_paid and p_payment_method is not null then
    raise exception 'Invalid payment method' using errcode = '22023';
  end if;

  if coalesce(p_spend_pass, false) and (not p_paid or coalesce(p_refund_pass, false)) then
    raise exception 'Invalid pass operation' using errcode = '22023';
  end if;

  if coalesce(p_refund_pass, false) and p_paid then
    raise exception 'Invalid pass operation' using errcode = '22023';
  end if;

  select data into extras_data
  from public.tournament_extras
  where tournament_id = p_tournament_id
  for update;

  if not found then
    raise exception 'Player not found' using errcode = 'P0002';
  end if;

  roster_path := case when coalesce(p_settling, false) then array['settling', 'players'] else array['players'] end;
  players_list := extras_data #> roster_path;

  select (entry.position - 1)::integer, entry.player
  into player_index, updated_player
  from jsonb_array_elements(coalesce(players_list, '[]'::jsonb))
    with ordinality as entry(player, position)
  where entry.player->>'id' = p_player_id
  limit 1;

  if not found then
    raise exception 'Player not found' using errcode = 'P0002';
  end if;

  if coalesce(p_spend_pass, false) then
    if p_account_id is null then
      raise exception 'No account for free pass' using errcode = 'PT409';
    end if;

    if coalesce(updated_player->>'freePass', '') <> '' then
      raise exception 'Free pass already applied' using errcode = 'PT409';
    end if;

    select gender
    into player_gender
    from public.client_bot_users
    where id = p_account_id
    for update;

    if not found then
      raise exception 'No account for free pass' using errcode = 'PT409';
    end if;

    select coalesce(array_agg(expires_at order by expires_at asc), array[]::timestamptz[])
    into pass_expirations
    from public.player_passes
    where account_id = p_account_id
      and status = 'active'
      and expires_at > now_ts;

    pass_count := coalesce(array_length(pass_expirations, 1), 0);

    select coalesce(array_agg(req order by req asc), array[]::timestamptz[])
    into event_deadlines
    from (
      select greatest(e.starts_at, now_ts) as req
      from public.event_signups s
      join public.tournament_events e on e.id = s.event_id
      where s.user_id = p_account_id
        and (p_event_id is null or s.event_id <> p_event_id)
        and s.use_pass = 'regular'
        and s.status in ('signed_up', 'reserved')
        and e.buy_in > 0
        and (not e.free_entry_for_women or player_gender is distinct from 'female')
        and (
          coalesce(e.late_entry_until, e.starts_at) >= now_ts
          or (e.starts_at at time zone 'Europe/Moscow')::date
            = (now_ts at time zone 'Europe/Moscow')::date
          or (now_ts >= e.starts_at and now_ts < e.starts_at + interval '6 hours')
        )
      union all
      select now_ts as req
    ) all_events;

    foreach req_ts in array event_deadlines loop
      while pass_idx <= pass_count and pass_expirations[pass_idx] <= req_ts loop
        pass_idx := pass_idx + 1;
      end loop;
      if pass_idx > pass_count then
        raise exception 'No free pass available' using errcode = 'PT409';
      end if;
      pass_idx := pass_idx + 1;
    end loop;

    perform public.consume_player_passes(p_account_id, 1, 'spent', now_ts, false);

    if p_event_id is not null then
      update public.event_signups
      set use_pass = 'regular'
      where event_id = p_event_id
        and user_id = p_account_id
        and status = 'seated'
        and use_pass = 'none';
    end if;

    updated_player := updated_player || jsonb_build_object(
      'accountId', coalesce(nullif(updated_player->>'accountId', ''), p_account_id::text),
      'freePass', 'regular',
      'freePassAtPayment', true,
      'paid', true,
      'paidAt', to_char(now_ts at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'paymentMethod', p_payment_method
    );
  elsif coalesce(p_refund_pass, false) then
    if coalesce(updated_player->'freePassAtPayment', 'false'::jsonb) = 'true'::jsonb
       and coalesce(updated_player->>'freePass', '') = 'regular' then
      refund_account := p_account_id;
      if refund_account is null
         and coalesce(updated_player->>'accountId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        refund_account := (updated_player->>'accountId')::uuid;
      end if;

      if refund_account is not null then
        perform 1 from public.client_bot_users where id = refund_account for update;

        -- Restore the most recently spent pass if it has not expired yet; otherwise grant a new one.
        select id into restored_id
        from public.player_passes
        where account_id = refund_account
          and status = 'spent'
          and expires_at > now_ts
        order by spent_at desc nulls last, id desc
        limit 1;

        if restored_id is not null then
          update public.player_passes
          set status = 'active', spent_at = null
          where id = restored_id;
          perform public.sync_account_free_entries(refund_account, now_ts);
        else
          perform public.grant_new_passes(refund_account, 1, 'other', null, now_ts);
        end if;

        if p_event_id is not null then
          update public.event_signups
          set use_pass = 'none'
          where event_id = p_event_id
            and user_id = refund_account
            and status = 'seated'
            and use_pass = 'regular';
        end if;
      end if;

      updated_player := (updated_player - 'freePassAtPayment') || jsonb_build_object(
        'freePass', null,
        'paid', false,
        'paidAt', null,
        'paymentMethod', null
      );
    else
      updated_player := updated_player || jsonb_build_object(
        'paid', false,
        'paidAt', null,
        'paymentMethod', null
      );
    end if;
  else
    updated_player := updated_player || jsonb_build_object(
      'paid', p_paid,
      'paidAt', case when p_paid then to_char(now_ts at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
      'paymentMethod', case when p_paid then p_payment_method end
    );
  end if;

  update public.tournament_extras
  set data = jsonb_set(extras_data, roster_path || player_index::text, updated_player, false)
  where tournament_id = p_tournament_id;

  return updated_player;
end;
$$;

revoke all on function public.record_tournament_player_pass_payment(
  uuid, text, boolean, text, boolean, boolean, boolean, uuid, uuid
) from public, anon, authenticated;

grant execute on function public.record_tournament_player_pass_payment(
  uuid, text, boolean, text, boolean, boolean, boolean, uuid, uuid
) to service_role;

notify pgrst, 'reload schema';
