begin;
do $$
declare
  main uuid := '00000000-0000-0000-0000-000000000001';
  poster uuid;
begin
  assert public.get_admin_state()#>>'{tournament,id}' = main::text;
  insert into tournament_events(title, starts_at, is_published) values ('Solo', now(), true) returning id into poster;
  update timer_state set status='running',level_started_at=now(),registration_closes_at=now()+interval '1 hour' where tournament_id=main;
  assert (select event_id=poster from timer_state where tournament_id=main);
  update timer_state set status='finished', finished_at=now() where tournament_id=main;
  assert (select late_entry_finished_at is not null from tournament_events where id=poster);
end $$;
rollback;
