create table public.staff_availability_polls (
  week_of date not null,
  telegram_id bigint not null,
  poll_id text unique,
  last_update_id bigint,
  primary key (week_of, telegram_id)
);

alter table public.staff_availability_polls enable row level security;
revoke all on table public.staff_availability_polls from public, anon, authenticated;
grant select, insert, update, delete on table public.staff_availability_polls to service_role;

update public.tma_admins
set name = 'Лиза'
where telegram_id = 1013152381 and lower(btrim(name)) = 'флор';
