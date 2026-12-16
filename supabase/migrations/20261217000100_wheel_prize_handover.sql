-- A win and its delivery are independent of whether Telegram has notified anyone.
alter table public.lucky_wheel_draws add column if not exists issued_at timestamptz;
grant update (issued_at) on public.lucky_wheel_draws to service_role;

create or replace function public.claim_lucky_wheel_admin_digest(p_now timestamptz default now())
returns table (period_start timestamptz, period_end timestamptz, attempts integer, prizes jsonb)
language plpgsql volatile set search_path = ''
as $$
declare
  v_noon timestamptz;
  v_end timestamptz;
  v_attempts integer;
begin
  v_noon := (date_trunc('day', (p_now at time zone 'Europe/Moscow') - interval '12 hours')
    + interval '12 hours') at time zone 'Europe/Moscow';
  if v_noon <= public.battle_pass_launch() then
    return;
  end if;

  -- Enqueue only nonempty periods. An explicit conflict column named period_end
  -- would collide with the PL/pgSQL output variable of the same name.
  insert into public.lucky_wheel_admin_digests (period_end, available_at)
  select v_noon, p_now
  where not exists (select from public.lucky_wheel_admin_digests g where g.period_end = v_noon)
    and exists (
      select from public.lucky_wheel_draws d
      where d.prize in ('hoodie', 'shirt', 'deck', 'socks')
        and d.created_at >= v_noon - interval '24 hours' and d.created_at < v_noon
    )
  on conflict do nothing;

  -- Prioritize today's report, but keep retrying a failed delivery across noon.
  with due as (
    select g.period_end from public.lucky_wheel_admin_digests g
    where g.period_end <= v_noon and g.sent_at is null and g.available_at <= p_now
    order by g.period_end desc limit 1 for update skip locked
  )
  update public.lucky_wheel_admin_digests g
  set attempts = g.attempts + 1,
      available_at = p_now + case when g.attempts < 5 then interval '5 minutes' else interval '30 minutes' end
  from due where g.period_end = due.period_end
  returning g.period_end, g.attempts into v_end, v_attempts;

  if not found then return; end if;

  return query
    select v_end - interval '24 hours', v_end, v_attempts,
      jsonb_agg(jsonb_build_object(
        'draw_id', d.id,
        'player_name', coalesce(nullif(btrim(d.player_name), ''), nullif(btrim(u.display_name), '')),
        'prize', d.prize
      ) order by d.created_at, d.id)
    from public.lucky_wheel_draws d
    left join public.client_bot_users u on u.id = d.account_id
    where d.prize in ('hoodie', 'shirt', 'deck', 'socks')
      and d.created_at >= v_end - interval '24 hours' and d.created_at < v_end
    having count(*) > 0;
end;
$$;
