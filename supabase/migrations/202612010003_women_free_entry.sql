alter table public.client_bot_users
  add column if not exists gender text check (gender in ('female', 'male'));

alter table public.tournament_events
  add column if not exists free_entry_for_women boolean not null default false;

notify pgrst, 'reload schema';
