create table public.music_track_prizes (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.client_bot_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  submission_id uuid unique,
  submitted_at timestamptz,
  track_url text,
  track_title text,
  track_artist text,
  handled_as text check (handled_as in ('queued', 'skipped')),
  check ((submission_id is null) = (submitted_at is null)),
  check ((track_url is null) = (submitted_at is null)),
  check (handled_as is null or submitted_at is not null)
);

create index music_track_prizes_account_idx
  on public.music_track_prizes (account_id, created_at, id);
create index music_track_prizes_queue_idx
  on public.music_track_prizes (submitted_at, id)
  where submitted_at is not null and handled_as is null;

alter table public.music_track_prizes enable row level security;
revoke all on table public.music_track_prizes from public, anon, authenticated;
grant select, insert, update on table public.music_track_prizes to service_role;
