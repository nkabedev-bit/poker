begin;
create table public.game_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(btrim(name)) between 1 and 64),
  config jsonb not null check (config->>'version'='1' and jsonb_array_length(config->'levels') > 0)
);
alter table public.game_templates enable row level security;
create policy manage_templates on public.game_templates for all to authenticated using(true) with check(true);
revoke all on public.game_templates from public, anon;
grant select,insert,update,delete on public.game_templates to authenticated, service_role;

-- Apply all settings or none. Preserve club-level directories and the cash desk's last settlement.
create function public.apply_game_template(p_game uuid, p_template uuid)
returns void language plpgsql set search_path=public as $$
declare
  c jsonb;
  x jsonb;
  phase public.timer_status;
begin
  select config into strict c from game_templates where id=p_template;
  perform 1 from tournaments where id=p_game for update;
  select status into strict phase from timer_state where tournament_id=p_game for update;
  insert into tournament_extras(tournament_id) values(p_game) on conflict do nothing;
  select data into strict x from tournament_extras where tournament_id=p_game for update;
  if phase not in ('not_started','finished') or jsonb_array_length(coalesce(x->'players','[]')) > 0 then
    raise exception 'Game already occupied';
  end if;
  update tournaments set name=c->>'title', logo_url=c->>'logo', starting_stack=(c->>'stack')::int,
    registration_minutes=(c->>'minutes')::int, registration_status='open' where id=p_game;
  delete from blind_levels where tournament_id=p_game;
  insert into blind_levels(tournament_id,level_order,small_blind,big_blind,ante,duration_seconds,
    is_break,break_duration_seconds,reentry_closes,double_reentry_available)
  select p_game,l.* from jsonb_to_recordset(c->'levels') as l(level_order int, small_blind int,
    big_blind int, ante int, duration_seconds int, is_break boolean, break_duration_seconds int,
    reentry_closes boolean, double_reentry_available boolean);
  update tournament_extras set data=x || jsonb_build_object(
    'settings', (c->'settings') || jsonb_build_object('sheetsSessionStartedAt',x#>'{settings,sheetsSessionStartedAt}'),
    'pts',coalesce(x->'pts','{}') || (c->'points'), 'prizes', c->'prizes','tableFormats','[]'::jsonb)
    where tournament_id=p_game;
  update timer_state set status='not_started',current_level_index=0,level_started_at=null,
    paused_remaining_seconds=null,finished_at=null,registration_closes_at=null,event_id=null
    where tournament_id=p_game;
end $$;
revoke all on function public.apply_game_template(uuid,uuid) from public,anon;
grant execute on function public.apply_game_template(uuid,uuid) to authenticated,service_role;
commit;
