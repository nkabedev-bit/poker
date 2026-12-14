begin;
set local role authenticated;
do $$
declare tpl uuid; game uuid;
begin
  assert not has_table_privilege('anon','public.game_templates','select');
  assert not has_table_privilege('authenticated','public.game_entries','select');
  assert not has_table_privilege('authenticated','public.game_control','delete');
  assert not has_function_privilege('anon','public.desk_games()','execute');
  assert not has_function_privilege('anon','public.get_game_state(uuid)','execute');
  assert not has_function_privilege('anon','public.freeze_game(uuid)','execute');
  assert not has_function_privilege('authenticated','public.settle_game(uuid,jsonb)','execute');
  assert has_function_privilege('service_role','public.settle_game(uuid,jsonb)','execute');
  assert not has_function_privilege('anon','public.patch_game_data(uuid,jsonb)','execute');
  assert not has_function_privilege('authenticated','public.get_game_live_state(uuid,boolean)','execute');
  assert has_function_privilege('service_role','public.get_game_live_state(uuid,boolean)','execute');
  insert into game_templates(name,config) values ('Staff',
    '{"version":1,"title":"Test","minutes":80,"stack":20000,"settings":{"tablesCount":1},"points":{},"prizes":[],
    "levels":[{"level_order":1,"small_blind":100,"big_blind":200,"ante":200,"is_break":false,
    "duration_seconds":600,"double_reentry_available":true,"reentry_closes":false}]}') returning id into tpl;
  insert into tournament_events(title,starts_at,game_template_id,is_published,late_entry_stage)
    values('Admin',now(),tpl,true,'level:1') returning id into game;
  assert (get_game_state(game)#>>'{tournament,id}')::uuid=game;
  assert exists(select from desk_games() where id=game);
  update timer_state set status='running',level_started_at=now(),registration_closes_at=null where tournament_id=game;
  assert (get_game_state(game)#>>'{timerState,status}')='running';
  perform patch_game_data(game,'{"settings":{"addonPrice":123}}');
  assert get_game_state(game)#>>'{extras,settings,addonPrice}'='123';
  assert freeze_game(game)#>>'{settings,addonPrice}'='123';
  assert get_game_state(game)#>>'{timerState,status}'='finished';
end $$;
rollback;
