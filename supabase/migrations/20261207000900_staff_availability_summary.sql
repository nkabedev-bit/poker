alter table public.staff_availability_polls
  add column if not exists selected_days smallint[];

create table if not exists public.staff_availability_summaries (
  week_of date primary key,
  sent_at timestamptz not null default now(),
  reason text not null
);

alter table public.staff_availability_summaries enable row level security;
revoke all on table public.staff_availability_summaries from public, anon, authenticated;
grant select, insert, update, delete on table public.staff_availability_summaries to service_role;
