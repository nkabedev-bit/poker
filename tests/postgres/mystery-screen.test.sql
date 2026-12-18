-- Run in an isolated database with the project tables and elimination RPCs.
\set ON_ERROR_STOP on
begin;
do $$
declare
  t uuid := gen_random_uuid();
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  u uuid := gen_random_uuid();
  cards jsonb := '[
    {"id":"off","label":"Off","kind":"other","amount":1,"weight":0,"limit":null},
    {"id":"zero","label":"Zero","kind":"other","amount":1,"weight":50,"limit":0},
    {"id":"bb","label":"4 BB","kind":"bigBlinds","amount":4,"weight":1,"limit":1},
    {"id":"pts","label":"50 pts","kind":"points","amount":50,"weight":1,"limit":1}]';
  passes jsonb := '[{"id":"ticket","label":"Tickets","kind":"pass","amount":2,"weight":1,"limit":1}]';
  gift jsonb := '[{"id":"hoodie","label":"Hoodie","kind":"other","amount":1,"weight":1,"limit":null}]';
  winners jsonb := '[{"id":"x"},{"id":"y"}]';
  result jsonb;
  log_id uuid;
begin
  assert not has_function_privilege('authenticated','public.record_screen_elimination(uuid,uuid,jsonb,numeric,jsonb,text,text,bigint,boolean,boolean)','execute');
  assert not has_function_privilege('anon','public.undo_screen_elimination(uuid,uuid,text)','execute');
  insert into tournaments(id) values(t);
  insert into timer_state(tournament_id,status) values(t,'running');
  insert into client_bot_users(id,telegram_id,chat_id,free_entries) values(u,9876543210,9876543210,3);
  insert into tournament_extras(tournament_id,data) values(t,jsonb_build_object(
    'settings',jsonb_build_object('isBounty',true,'bountyType','mystery','sheetsSessionStartedAt','game1',
      'mysteryScreen', jsonb_build_object('enabled',true,'prizes',cards)),
    'players',jsonb_build_array(
      '{"id":"x","name":"X","status":"active","stack":100,"table":1,"seat":1,"telegramId":9876543210,"mysteryBountyPoints":15}'::jsonb,
      '{"id":"y","name":"Y","status":"active","stack":100,"table":1,"seat":2,"mysteryBountyPoints":15}'::jsonb,
      jsonb_build_object('id',a,'name','A','status','active','table',1,'seat',3),
      jsonb_build_object('id',b,'name','B','status','active','table',1,'seat',4))));
  result := record_screen_elimination(t,a,winners,500,cards,'game1','split',null,false,false);
  log_id := (result#>>'{elimination,id}')::uuid;
  assert (result#>>'{players,0,stack}')::numeric + (result#>>'{players,1,stack}')::numeric = 2200;
  assert (result#>>'{players,0,mysteryBountyPoints}')::numeric + (result#>>'{players,1,mysteryBountyPoints}')::numeric = 80;
  assert (result#>>'{players,0,bountyCount}')::numeric = .5;
  assert (record_screen_elimination(t,a,winners,500,cards,'game1','split',null,false,false)->>'duplicate')::boolean;
  begin
    perform record_screen_elimination(t,b,winners,500,cards,'game1','empty',null,false,false);
    assert false;
  exception when sqlstate 'PT409' then assert sqlerrm like 'Не хватает призов%'; end;
  result := undo_screen_elimination(t,log_id,'none');
  assert (result#>>'{0,stack}')::numeric = 100 and (result#>>'{1,stack}')::numeric = 100;
  assert (result#>>'{0,mysteryBountyPoints}')::numeric = 15 and (result#>>'{1,mysteryBountyPoints}')::numeric = 15;
  update tournament_extras set data=jsonb_set(data,'{settings,mysteryScreen,prizes}',passes) where tournament_id=t;
  begin
    perform record_screen_elimination(t,a,winners,500,passes,'game1','short',null,false,false);
    assert false;
  exception when sqlstate 'PT409' then assert sqlerrm like 'Не хватает призов%'; end;
  assert (select free_entries=3 from client_bot_users where id=u);
  assert not exists(select from bounty_log where tournament_id=t);
  result := record_screen_elimination(t,a,'[{"id":"x"}]',500,passes,'game1','pass',null,false,false);
  log_id := (result#>>'{elimination,id}')::uuid;
  assert (select free_entries=5 from client_bot_users where id=u);
  perform undo_screen_elimination(t,log_id,'single');
  assert (select uses_reentry from bounty_log where id=log_id);
  assert (select free_entries=5 from client_bot_users where id=u);
  perform undo_screen_elimination(t,log_id,'none');
  assert (select free_entries=3 from client_bot_users where id=u);
  result := record_screen_elimination(t,a,'[{"id":"y"}]',500,passes,'game1','guest',null,false,false);
  assert result#>>'{elimination,killers,0,screenCard,passAccountId}' is null;
  update tournament_extras set data=jsonb_set(data,'{settings,sheetsSessionStartedAt}','"game2"') where tournament_id=t;
  result := record_screen_elimination(t,b,'[{"id":"x"}]',500,passes,'game2','fresh',null,false,false);
  assert (select free_entries=5 from client_bot_users where id=u);
  perform undo_screen_elimination(t,(result#>>'{elimination,id}')::uuid,'none');
  update tournament_extras set data=jsonb_set(data,'{settings,mysteryScreen,prizes}',gift) where tournament_id=t;
  result := record_screen_elimination(t,b,'[{"id":"x"}]',500,gift,'game2','other',null,true,false);
  assert result#>>'{elimination,killers,0,prizeLabel}' = 'Hoodie';
  assert (result#>>'{players,0,stack}')::numeric = 100 and (result#>>'{players,0,mysteryBountyPoints}')::numeric = 15;
  update tournament_extras set data=jsonb_set(data,'{settings,mysteryScreen,enabled}','false') where tournament_id=t;
  begin
    perform record_screen_elimination(t,b,winners,500,gift,'game2','off',null,false,false);
    assert false;
  exception when sqlstate 'PT409' then assert sqlerrm like 'Настройки Mystery Bounty%'; end;
end $$;
rollback;
