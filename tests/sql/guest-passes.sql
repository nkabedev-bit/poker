-- Run with psql -v ON_ERROR_STOP=1 in an empty test database with Supabase roles.
begin;
create table public.client_bot_users (
  id uuid primary key default gen_random_uuid(), display_name text, profile_submitted_at timestamptz,
  nickname_key text generated always as (regexp_replace(lower(display_name), '[^a-z0-9а-яё]', '', 'g')) stored,
  free_entries integer default 0
);
create table public.raffle_winners (
  raffle_id text unique, kind text default 'regular', account_id uuid, telegram_id bigint,
  player_name text, created_at timestamptz default now()
);
\ir ../../supabase/migrations/20261220000100_guest_passes.sql

insert into raffle_winners(raffle_id, player_name) values ('a','Турбо'), ('ledger-b','Турбо');
insert into raffle_winners(raffle_id,player_name,account_id) values ('c','Турбо',gen_random_uuid());
insert into client_bot_users(display_name) values ('ТУР-БО');
do $$ begin
  assert (select free_entries = 0 from client_bot_users);
  update client_bot_users set profile_submitted_at = now();
  assert (select free_entries = 1 from client_bot_users);
  insert into guest_passes(source, source_id, player_name) values ('win','seat','турбо');
  assert (select free_entries = 2 from client_bot_users);
  update client_bot_users set free_entries = 0;
  insert into guest_passes(source, source_id, player_name) values ('win','seat','турбо') on conflict do nothing;
  update client_bot_users set profile_submitted_at = now();
  assert (select free_entries = 0 from client_bot_users);
  insert into client_bot_users(display_name,profile_submitted_at) values ('турбо',now());
  insert into raffle_winners(raffle_id, player_name) values ('d','Турбо');
  assert (select sum(free_entries) = 0 from client_bot_users);
  assert (select count(*) = 1 from guest_passes where credited_to is null);
end $$;

create table public.bounty_log (
  id uuid primary key default gen_random_uuid(), recorded_at timestamptz default now(),
  cancelled boolean default false, players_before jsonb, killers jsonb
);
\ir ../../supabase/migrations/20261220000200_guest_mystery_passes.sql
do $$
declare
  draw uuid;
  roster jsonb := '[{"id":"a","name":"Карсар5"},{"id":"b","name":"Member","accountId":"linked"}]';
  cards jsonb := '[{"id":"a","screenCard":{"session":"test","kind":"pass","amount":2,"passAccountId":null}},
                   {"id":"b","screenCard":{"session":"test","kind":"pass","amount":1,"passAccountId":"linked"}}]';
  joker jsonb := '[{"id":"a","guestPassId":"physical","guestPassCount":2}]';
begin
  insert into bounty_log(players_before,killers) values(roster,cards) returning id into draw;
  assert (select count(*)=2 from guest_passes where source='mystery' and credited_to is null);
  delete from bounty_log where id=draw;
  assert not exists(select from guest_passes where source='mystery');
  insert into bounty_log(players_before,killers) values(roster,cards) returning id into draw;
  perform public.save_guest_mystery_passes(b) from bounty_log b where id=draw;
  insert into client_bot_users(display_name,profile_submitted_at) values ('карсар5',now());
  assert (select free_entries=2 from client_bot_users where nickname_key='карсар5');
  update client_bot_users set free_entries=1 where nickname_key='карсар5';
  begin
    delete from bounty_log where id=draw;
    raise exception 'spent award was revoked';
  exception when sqlstate 'PT409' then null;
  end;
  assert (select count(*)=2 from guest_passes where source='mystery');
  update client_bot_users set free_entries=2 where nickname_key='карсар5';
  delete from bounty_log where id=draw;
  assert (select free_entries=0 from client_bot_users where nickname_key='карсар5');
  insert into bounty_log(players_before,killers) values(roster,joker) returning id into draw;
  delete from bounty_log where id=draw;
  insert into bounty_log(players_before,killers) values(roster,joker);
  assert (select free_entries=2 from client_bot_users where nickname_key='карсар5');
  perform public.revoke_guest_mystery_passes('physical');
  assert (select free_entries=0 from client_bot_users where nickname_key='карсар5');
end $$;
rollback;
