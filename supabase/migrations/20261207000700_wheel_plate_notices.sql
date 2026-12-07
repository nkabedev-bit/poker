alter table public.lucky_wheel_draws add column plate_notice_seen_at timestamptz;
grant update (plate_notice_seen_at) on public.lucky_wheel_draws to service_role;

-- A newer win supersedes an older notice. Existing winners start with an
-- unread notice because the draw already records their one-month entitlement.
create function public.read_lucky_wheel_plate_notice(p_account uuid)
returns uuid language sql stable set search_path = ''
as $$
  select latest.id from (
    select id, plate_notice_seen_at from public.lucky_wheel_draws
    where account_id = p_account and prize = 'plate' and created_at <= now()
    order by created_at desc, id desc limit 1
  ) latest
  where latest.plate_notice_seen_at is null
    and exists (select 1 from public.lucky_wheel_plate_expirations(array[p_account]))
$$;

revoke execute on function public.read_lucky_wheel_plate_notice(uuid) from public, anon, authenticated;
grant execute on function public.read_lucky_wheel_plate_notice(uuid) to service_role;
