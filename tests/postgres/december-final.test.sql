-- Run in an empty scratch database with Supabase roles.
begin;
create table client_bot_users(id uuid primary key default gen_random_uuid(), telegram_id bigint);
create table tournament_events(id uuid primary key, starts_at timestamptz, is_published boolean,
  max_players integer, max_duo_tickets integer);
create table event_signups(event_id uuid, user_id uuid, telegram_id bigint, status text,
  ticket_type text, use_pass text, notified_at timestamptz, waitlist_offered_at timestamptz,
  waitlist_offer_expires_at timestamptz, duo_host_user_id uuid, duo_partner_user_id uuid,
  unique(event_id,user_id));
\ir ../../supabase/migrations/20261207000300_event_invite_only.sql
\ir ../../supabase/migrations/20261221000100_december_invites.sql
-- Freeze only the scratch functions so this test also works after the event.
do $$
declare
  fn regprocedure;
begin
  foreach fn in array array['seed_december_invites(uuid,jsonb)'::regprocedure,
    'answer_december_invite(integer,bigint,boolean)'::regprocedure] loop
    execute replace(pg_get_functiondef(fn),'now()', 'timestamptz ''2026-12-27 01:00+03''');
  end loop;
end $$;
do $$
declare
  final uuid := gen_random_uuid();
  regular uuid := gen_random_uuid();
  ranking jsonb;
begin
  insert into tournament_events values
    (regular,'2026-12-27 18:00+03',true,50,0,false),
    (final,'2026-12-27 18:00+03',true,10,0,true);
  insert into client_bot_users(telegram_id) select generate_series(1,14);
  select jsonb_agg(jsonb_build_object('rank',telegram_id,'telegram_id',telegram_id,
    'user_id',id,'player_name','Player '||telegram_id)) into ranking from client_bot_users;
  perform seed_december_invites(final,ranking);
  perform seed_december_invites(final,ranking);
  assert (select count(*)=10 from december_invites where state='pending');
  assert answer_december_invite(11,11,true)='invalid';
  assert answer_december_invite(1,2,false)='invalid';
  assert answer_december_invite(1,1,false)='no';
  assert answer_december_invite(1,1,true)='no';
  assert (select state='waiting' from december_invites where rank=12);
  assert answer_december_invite(2,2,false)='no';
  assert answer_december_invite(11,11,true)='yes';
  assert answer_december_invite(11,11,false)='yes';
  assert answer_december_invite(12,12,false)='no';
  assert answer_december_invite(13,13,true)='yes';
  assert (select state='waiting' from december_invites where rank=14);
  for n in 3..10 loop
    assert answer_december_invite(n,n,true)='yes';
  end loop;
  assert (select count(*)=10 from event_signups where event_id=final and status='signed_up');
  assert not exists(select from event_signups where event_id=regular);
end $$;
rollback;
