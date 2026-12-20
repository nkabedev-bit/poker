-- A guest's seat UUID or draw UUID identifies a single prize, even after it is spent.
create table if not exists public.guest_passes (
  source text not null check (source in ('raffle','win')),
  source_id text not null,
  player_name text not null,
  nickname_key text generated always as
    (regexp_replace(lower(player_name), '[^a-z0-9а-яё]', '', 'g')) stored,
  won_at timestamptz not null default now(),
  credited_to uuid,
  credited_at timestamptz,
  primary key (source, source_id)
);
alter table public.guest_passes enable row level security;
revoke all on public.guest_passes from public, anon, authenticated;
grant select, insert on public.guest_passes to service_role;
create index if not exists guest_passes_pending on public.guest_passes(nickname_key)
  where credited_to is null;

-- Both arrival orders (prize first or registration first) use the same lock.
create or replace function public.credit_guest_passes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  recipient uuid;
  awarded integer;
begin
  if coalesce(new.nickname_key, '') = '' then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('guest-pass:' || new.nickname_key, 0));
  select u.id into recipient from public.client_bot_users u
    where u.nickname_key = new.nickname_key and u.profile_submitted_at is not null
      and not exists (select 1 from public.client_bot_users other_user
        where other_user.nickname_key = new.nickname_key and other_user.id <> u.id)
    for update;
  if recipient is null then return new; end if;

  update public.guest_passes set credited_to = recipient, credited_at = now()
    where nickname_key = new.nickname_key and credited_to is null;
  get diagnostics awarded = row_count;
  if awarded > 0 then
    update public.client_bot_users set free_entries = coalesce(free_entries,0) + awarded
      where id = recipient;
  end if;
  return new;
end $$;
revoke all on function public.credit_guest_passes() from public, anon, authenticated;

create or replace trigger guest_pass_saved after insert on public.guest_passes
  for each row execute function public.credit_guest_passes();
create or replace trigger guest_profile_created after insert on public.client_bot_users
  for each row when (new.profile_submitted_at is not null)
  execute function public.credit_guest_passes();
create or replace trigger guest_profile_completed after update of profile_submitted_at on public.client_bot_users
  for each row when (old.profile_submitted_at is null and new.profile_submitted_at is not null)
  execute function public.credit_guest_passes();

create or replace function public.save_guest_raffle_pass() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.guest_passes(source, source_id, player_name, won_at)
    values ('raffle', new.raffle_id, new.player_name, new.created_at)
    on conflict do nothing;
  return new;
end $$;
revoke all on function public.save_guest_raffle_pass() from public, anon, authenticated;
create or replace trigger guest_raffle_win after insert on public.raffle_winners
  for each row when (new.kind = 'regular' and new.account_id is null and new.telegram_id is null
    and new.raffle_id not like 'ledger-%')
  execute function public.save_guest_raffle_pass();

-- Only the verified outstanding draw predating this migration. Imported ledger
-- rows do not say who already received or spent their prize.
insert into public.guest_passes(source, source_id, player_name, won_at)
select 'raffle', raffle_id, player_name, created_at from public.raffle_winners
where raffle_id = '3bba2701-670e-42e3-9c6d-c430a4b5fdf3'
  and kind = 'regular' and account_id is null and telegram_id is null
on conflict do nothing;
notify pgrst, 'reload schema';
