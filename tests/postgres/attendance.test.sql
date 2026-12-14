begin;
do $$
declare
  main uuid := '00000000-0000-0000-0000-000000000001';
  poster uuid;
  yes_token uuid;
  no_token uuid;
  stale uuid;
begin
  insert into tournament_events(title, starts_at, is_published) values ('Solo', now(), true) returning id into poster;
  insert into client_bot_users(telegram_id,chat_id) select i,i from generate_series(101,110) i;
  insert into event_signups(event_id,telegram_id,user_id,status)
    select poster,telegram_id,id,case telegram_id when 102 then 'reserved' when 103 then 'seated'
      when 104 then 'waitlist' when 105 then 'cancelled' else 'signed_up' end
    from client_bot_users where telegram_id between 101 and 109;
  insert into tournament_extras(tournament_id) values(main) on conflict do nothing;
  update tournament_extras set data=data||'{"players":[{"telegramId":106}]}'::jsonb where tournament_id=main;
  update timer_state set status='running',level_started_at=now(),registration_closes_at=now()+interval '1 hour' where tournament_id=main;
  insert into event_signups(event_id,telegram_id,user_id)
    select poster,telegram_id,id from client_bot_users where telegram_id=110;
  create temporary table asked as select * from claim_start_attendance(main);
  assert (select array_agg(chat_id order by chat_id) from asked)=array[101,102,107,108,109]::bigint[];
  update timer_state set status='paused',paused_remaining_seconds=100 where tournament_id=main;
  update timer_state set status='running',level_started_at=now(),registration_closes_at=now()+interval '1 hour' where tournament_id=main;
  assert not exists(select from claim_start_attendance(main));
  select token into yes_token from asked where chat_id=102;
  select token into no_token from asked where chat_id=101;
  assert answer_start_attendance(no_token,102,false) is null;
  assert answer_start_attendance(yes_token,102,true)=poster;
  assert answer_start_attendance(yes_token,102,false) is null;
  assert (select status='reserved' from event_signups where telegram_id=102);
  assert answer_start_attendance(no_token,101,false)=poster;
  assert (select status='cancelled' from event_signups where telegram_id=101);
  assert (select count(*)=1 from signup_cancellations where event_id=poster);
  update event_signups set status='signed_up' where telegram_id=101;
  assert answer_start_attendance(no_token,101,false) is null;
  select token into stale from asked where chat_id=107;
  update event_signups set status='seated' where telegram_id=107;
  assert answer_start_attendance(stale,107,false) is null;
  select token into stale from asked where chat_id=109;
  update event_signups set status='cancelled' where telegram_id=109;
  update event_signups set status='signed_up' where telegram_id=109;
  assert answer_start_attendance(stale,109,false) is null;
  select token into stale from asked where chat_id=108;
  update timer_state set status='finished', finished_at=now() where tournament_id=main;
  assert answer_start_attendance(stale,108,false) is null;
end $$;
rollback;
