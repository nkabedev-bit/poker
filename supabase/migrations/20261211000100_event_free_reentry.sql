alter table public.event_signups
  add column if not exists free_reentry boolean not null default false;

notify pgrst, 'reload schema';
