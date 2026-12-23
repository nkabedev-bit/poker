create table public.client_login_links (
  account_id uuid primary key references public.client_bot_users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null
);

alter table public.client_login_links enable row level security;
revoke all on table public.client_login_links from public, anon, authenticated;
grant select, insert, update, delete on table public.client_login_links to service_role;
create policy client_login_links_service on public.client_login_links
  for all to service_role using (true) with check (true);
