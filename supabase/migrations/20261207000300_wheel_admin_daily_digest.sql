-- Replace per-win head-admin alerts with one daily digest at 12:00 Moscow time
-- covering all physical prizes (socks, shirt, hoodie, deck) won in the prior 24 hours.

create or replace function public.fulfill_lucky_wheel_draw()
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
    insert into public.lucky_wheel_notices (draw_id, recipient) values (new.id, 'player');
  end if;
  return new;
end;
$$;

create or replace function public.claim_lucky_wheel_notices(p_account uuid default null, p_request uuid default null)
returns table (draw_id uuid, recipient text, attempts integer, account_id uuid, player_name text, prize text)
language sql volatile set search_path = ''
as $$
  with pending as (
    select n.draw_id, n.recipient from public.lucky_wheel_notices n
    join public.lucky_wheel_draws d on d.id = n.draw_id
    left join public.client_bot_users u on u.id = d.account_id
    where n.sent_at is null and n.available_at <= now() and n.attempts < 6
      and n.recipient = 'player' and u.chat_id is not null
      and (p_account is null or (d.account_id = p_account and d.request_id = p_request))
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

create table public.lucky_wheel_admin_digests (
  period_end timestamptz primary key,
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  sent_at timestamptz
);
alter table public.lucky_wheel_admin_digests enable row level security;
revoke all on public.lucky_wheel_admin_digests from public, anon, authenticated;
grant select, insert, update on public.lucky_wheel_admin_digests to service_role;

create function public.claim_lucky_wheel_admin_digest(p_now timestamptz default now())
returns table (period_start timestamptz, period_end timestamptz, attempts integer, prizes jsonb)
language plpgsql volatile set search_path = ''
as $$
declare
  v_period_end timestamptz;
  v_period_start timestamptz;
  v_attempts integer;
  v_prizes jsonb;
begin
  v_period_end := (date_trunc('day', (p_now at time zone 'Europe/Moscow') - interval '12 hours')
    + interval '12 hours') at time zone 'Europe/Moscow';
  if v_period_end <= public.battle_pass_launch() then
    return;
  end if;
  v_period_start := v_period_end - interval '24 hours';

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'draw_id', d.id,
      'player_name', coalesce(nullif(btrim(d.player_name), ''), nullif(btrim(u.display_name), '')),
      'prize', d.prize
    ) order by d.created_at, d.id
  ), '[]'::jsonb)
  into v_prizes
  from public.lucky_wheel_draws d
  left join public.client_bot_users u on u.id = d.account_id
  where d.prize in ('socks', 'shirt', 'hoodie', 'deck')
    and d.created_at >= v_period_start
    and d.created_at < v_period_end
    and not exists (
      select 1 from public.lucky_wheel_notices n
      where n.draw_id = d.id and n.recipient = 'admin' and n.sent_at is not null
    );

  if jsonb_array_length(v_prizes) = 0 then
    return;
  end if;

  insert into public.lucky_wheel_admin_digests (period_end, available_at)
  values (v_period_end, p_now)
  on conflict (period_end) do nothing;

  update public.lucky_wheel_admin_digests g
  set attempts = g.attempts + 1,
      available_at = p_now + interval '5 minutes'
  where g.period_end = v_period_end
    and g.sent_at is null
    and g.available_at <= p_now
    and g.attempts < 6
  returning g.attempts into v_attempts;

  if not found then
    return;
  end if;

  return query select v_period_start, v_period_end, v_attempts, v_prizes;
end;
$$;

revoke execute on function public.claim_lucky_wheel_admin_digest(timestamptz) from public, anon, authenticated;
grant execute on function public.claim_lucky_wheel_admin_digest(timestamptz) to service_role;
