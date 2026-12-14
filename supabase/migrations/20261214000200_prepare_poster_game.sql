begin;
-- Keep the existing poster, signups and trigger-based game creation. An ad hoc
-- snapshot lives only inside this transaction, never in the club template menu.
create function public.prepare_poster_game(p_event uuid, p_template uuid, p_config jsonb)
returns uuid language plpgsql set search_path=public as $$
declare
  poster tournament_events%rowtype;
  source_id uuid := p_template;
begin
  select * into strict poster from tournament_events where id=p_event for update;
  if poster.game_template_id is not null then return p_event; end if;
  if source_id is null then
    insert into game_templates(name,config) values(gen_random_uuid()::text,p_config)
      returning id into source_id;
  end if;
  update tournament_events set game_template_id=source_id where id=p_event;
  if p_template is null then delete from game_templates where id=source_id; end if;
  update game_control set parallel_enabled=true where singleton and not parallel_enabled;
  return p_event;
end $$;
revoke all on function public.prepare_poster_game(uuid,uuid,jsonb) from public,anon;
grant execute on function public.prepare_poster_game(uuid,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
