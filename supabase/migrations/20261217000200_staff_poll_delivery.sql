-- No FK to tma_admins: removing and re-adding an account must keep its exclusion.
create table if not exists public.staff_availability_exclusions (
  telegram_id bigint primary key
);
alter table public.staff_availability_exclusions enable row level security;
revoke all on public.staff_availability_exclusions from public, anon, authenticated;
grant select on public.staff_availability_exclusions to service_role;

-- Preserve the two existing exclusions when upgrading. Additional accounts are private club data.
insert into public.staff_availability_exclusions (telegram_id)
values (511564749), (384428007)
on conflict do nothing;

create or replace view public.staff_availability_roster with (security_invoker = true) as
  select a.telegram_id, a.name, a.role from public.tma_admins a
  where a.telegram_id > 0 and not exists (
    select from public.staff_availability_exclusions e where e.telegram_id = a.telegram_id
  );
revoke all on public.staff_availability_roster from public, anon, authenticated;
grant select on public.staff_availability_roster to service_role;

-- Saving availability in the mini app and sending the poll are independent.
alter table public.staff_availability_polls
  add column if not exists poll_claimed_at timestamptz;

create or replace function public.claim_staff_availability_poll(p_week_of date, p_telegram_id bigint)
returns boolean
language plpgsql set search_path = ''
as $$
begin
  insert into public.staff_availability_polls as p (week_of, telegram_id, poll_claimed_at)
  select p_week_of, telegram_id, now()
  from public.staff_availability_roster where telegram_id = p_telegram_id
  on conflict (week_of, telegram_id) do update
    set poll_claimed_at = excluded.poll_claimed_at
    where p.poll_id is null and p.poll_claimed_at is null;
  return found;
end;
$$;

revoke all on function public.claim_staff_availability_poll(date, bigint) from public, anon, authenticated;
grant execute on function public.claim_staff_availability_poll(date, bigint) to service_role;

notify pgrst, 'reload schema';
