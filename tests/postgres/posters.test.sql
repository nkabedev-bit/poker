begin;
do $$
declare
  tpl uuid;
  a uuid;
  b uuid;
  main uuid := '00000000-0000-0000-0000-000000000001';
begin
  insert into game_templates(name,config) values ('Turbo',
    '{"version":1,"title":"Turbo","minutes":80,"stack":20000,"settings":{"tablesCount":1},"points":{},"prizes":[],
    "levels":[{"level_order":1,"small_blind":100,"big_blind":200,"ante":200,"is_break":false,
    "duration_seconds":600,"double_reentry_available":true,"reentry_closes":false}]}') returning id into tpl;
  insert into tournament_events(title, starts_at,game_template_id,is_published,buy_in,late_entry_stage)
    values('A',now(),tpl,true,500,'level:1') returning id into a;
  update game_templates set config=jsonb_set(config,'{stack}','10000') where id=tpl;
  insert into tournament_events(title, starts_at,game_template_id,is_published,buy_in)
    values('B',now(),tpl,true,900) returning id into b;
  delete from game_templates where id=tpl;
  assert (select starting_stack=20000 from tournaments where id=a);
  assert (select starting_stack=10000 from tournaments where id=b);
  assert (select double_reentry_available from blind_levels where tournament_id=a);
  assert (select data#>>'{settings,buyIn}'='900' from tournament_extras where tournament_id=b);
  assert (select event_id=a from timer_state where tournament_id=a);
  assert (select event_id=b from timer_state where tournament_id=b);
  update timer_state set status='running',level_started_at=now(),registration_closes_at=null where tournament_id=b;
  assert (select event_id=b from timer_state where tournament_id=b);
  assert get_game_live_state(b,true)->>'tournamentName'='B';
  begin
    update tournament_events set is_published=false where id=b;
    assert false,'cannot unpublish an active game';
  exception when sqlstate 'PT409' then assert sqlerrm like 'Сначала завершите%'; end;
  begin
    update timer_state set status='running',level_started_at=now(),registration_closes_at=null where tournament_id=b;
    assert false,'cannot double-start an active game';
  exception when sqlstate 'PT409' then assert sqlerrm like 'Этот турнир уже начался%'; end;
  assert get_game_state(a)#>>'{tournament,name}'='A';
  assert (get_game_state(a)#>>'{timerState,status}')='not_started';
  begin
    update timer_state set status='running',level_started_at=now(),registration_closes_at=null where tournament_id=a;
    raise exception 'unprotected' using errcode='23514';
  exception when raise_exception then
    assert sqlerrm like 'Нельзя запустить%';
  end;
  update timer_state set status='finished' where tournament_id=b;
  assert (select late_entry_finished_at is null from tournament_events where id=a);
  assert (select status='not_started' from timer_state where tournament_id=main);
end $$;
rollback;
