begin;
do $$
declare
  tpl uuid;
  a uuid; b uuid; c uuid;
  u uuid;
  p jsonb;
  seat_a jsonb;
  seat_b jsonb;
  original timestamptz;
  token_a uuid; token_b uuid;
begin
  insert into game_templates(name,config) values ('Parallel',
    '{"version":1,"title":"Test","minutes":80,"stack":20000,"settings":{"tablesCount":1},"points":{},"prizes":[],
    "levels":[{"level_order":1,"small_blind":100,"big_blind":200,"ante":200,"is_break":false,
    "duration_seconds":600,"double_reentry_available":true,"reentry_closes":false}]}') returning id into tpl;
  insert into tournament_events(title,starts_at,game_template_id,is_published,late_entry_stage)
    values('A',now(),tpl,true,'level:1') returning id into a;
  insert into tournament_events(title,starts_at,game_template_id,is_published,late_entry_stage)
    values('B',now(),tpl,true,'level:1') returning id into b;
  insert into tournament_events(title,starts_at,game_template_id,is_published,late_entry_stage)
    values('C',now(),tpl,true,'level:1') returning id into c;
  insert into client_bot_users(telegram_id,chat_id) values(12,12) returning id into u;
  insert into event_signups(event_id,telegram_id,user_id) values (a,12,u);
  begin
    insert into event_signups(event_id,telegram_id,user_id) values (b,12,u);
    assert false,'two bookings under default policy';
  exception when sqlstate 'PT409' then assert sqlerrm='Other game booked'; end;
  update game_control set parallel_enabled=true,allow_double_booking=true;
  insert into event_signups(event_id,telegram_id,user_id) values(b,12,u);
  update timer_state set status='running',level_started_at=now(),registration_closes_at=null where tournament_id in(a,b);
  assert (select count(distinct started_at)=2 from game_runs where game_id in(a,b));
  select token into strict token_a from claim_start_attendance(a) where chat_id=12;
  select token into strict token_b from claim_start_attendance(b) where chat_id=12;
  assert token_a<>token_b;
  assert answer_start_attendance(token_a,12,true)=a;
  assert (select coming is null from start_attendance where token=token_b);
  select started_at into original from game_runs where game_id=b;
  update timer_state set status='paused',paused_remaining_seconds=100 where tournament_id=a;
  assert (get_game_live_state(a,true)->>'status')='paused';
  assert (get_game_live_state(b,false)->>'status')='running';
  begin
    update timer_state set status='running',level_started_at=now() where tournament_id=c;
    assert false,'third start';
  exception when raise_exception then assert sqlerrm like 'Нельзя запустить%'; end;
  p:=jsonb_build_object('id',gen_random_uuid(),'name','Player','accountId',u,'telegramId',12,
    'status','active','seat',1,'stack',20000,'paid',false);
  seat_a:=append_tournament_player(a,p,1,1,9);
  update event_signups set status='seated' where event_id=a and user_id=u;
  p:=jsonb_set(p,'{id}',to_jsonb(gen_random_uuid()));
  begin
    perform append_tournament_player(b,p,1,1,9);
    assert false,'seated in two games';
  exception when sqlstate 'PT409' then assert sqlerrm like 'Игрок уже участвует%'; end;
  assert (select count(*)=0 from game_entries where game_id=b);
  perform patch_game_data(a,jsonb_build_object('players',jsonb_build_array(seat_a || '{"status":"eliminated","rebuys":2}')));
  assert other_live_games(b,u::text,'12','player')=1;
  seat_b:=append_tournament_player(b,p,1,1,9);
  assert (select data#>>'{players,0,rebuys}'='2' from tournament_extras where tournament_id=a);
  begin
    perform patch_game_data(a,jsonb_build_object('players',jsonb_build_array(seat_a)));
    assert false,'undo should not reactivate in two games';
  exception when sqlstate 'PT409' then assert sqlerrm like 'Игрок уже участвует%'; end;
  update tournaments set registration_status='closed' where id=a;
  assert (select late_entry_finished_at is not null from tournament_events where id=a);
  assert (select late_entry_finished_at is null from tournament_events where id=b);
  begin
    perform append_tournament_player(a,'{"name":"Late","id":"late","status":"active","seat":3}',1,1,9);
    assert false,'late entry after manual closure';
  exception when sqlstate 'PT409' then assert sqlerrm like 'Регистрация%'; end;
  update game_control set parallel_enabled=false;
  assert freeze_game(a)#>>'{players,0,rebuys}'='2';
  begin
    perform settle_game(a,'{"players":[],"settling":{"players":[]}}');
    assert false,'Never replace the cash desk with a stale empty roster';
  exception when sqlstate 'PT409' then assert sqlerrm like 'Состав изменился%'; end;
  assert (select settled_at is null from game_runs where game_id=a);
  assert settle_game(a,jsonb_build_object('players','[]'::jsonb,
    'settling',jsonb_build_object('players',freeze_game(a)->'players')));
  assert freeze_game(a) is null;
  assert not settle_game(a,'{"players":[],"settling":{"players":[]}}');
  assert (select data#>>'{settling,players,0,rebuys}'='2' from tournament_extras where tournament_id=a);
  assert (get_game_live_state(b,false)->>'activePlayers')::int=1;
  assert (select data#>>'{players,0,id}'=seat_b->>'id' from tournament_extras where tournament_id=b);
  assert (select (data#>>'{settings,sheetsSessionStartedAt}')::timestamptz=original from tournament_extras where tournament_id=b);
  assert (select late_entry_finished_at is null from tournament_events where id=b);
  assert (select count(*)=3 from desk_games());
  begin
    update event_signups set status='signed_up' where event_id=a and user_id=u;
    assert false,'finished games must reject new tickets';
  exception when raise_exception then assert sqlerrm='Event registration is closed'; end;
  update tournament_events set is_published=false where id=a;
  assert (select count(*)=2 from desk_games());
end $$;
rollback;
