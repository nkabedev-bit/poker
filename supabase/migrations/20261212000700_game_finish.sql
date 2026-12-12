begin;
-- A failed write of results, debts or finance can be retried from the same
-- frozen roster. Until the last transaction commits, the roster stays in place.
alter table public.game_runs add column settled_at timestamptz;

create function public.freeze_game(p_game uuid) returns jsonb
language plpgsql set search_path=public as $$
declare
  phase public.timer_status;
  x jsonb;
  settled timestamptz;
begin
  select status into strict phase from timer_state where tournament_id=p_game for update;
  select settled_at into settled from game_runs where game_id=p_game;
  if not found or phase='not_started' then
    raise exception 'Сначала запустите турнир' using errcode='PT409';
  end if;
  if settled is not null then return null; end if;
  select data into strict x from tournament_extras where tournament_id=p_game for update;
  if x#>>'{settings,sheetsSessionStartedAt}' is null or
     (x ? 'players' and jsonb_typeof(x->'players') is distinct from 'array') then
    raise exception 'Не удалось прочитать состав турнира';
  end if;
  if phase <> 'finished' then
    update timer_state set status='finished',current_level_index=0,
      finished_at=clock_timestamp(),paused_remaining_seconds=null where tournament_id=p_game;
  end if;
  return x;
end $$;
revoke all on function public.freeze_game(uuid) from public,anon;
grant execute on function public.freeze_game(uuid) to authenticated,service_role;

create function public.settle_game(p_game uuid,p_patch jsonb) returns boolean
language plpgsql security definer set search_path=public as $$
declare x jsonb; settled timestamptz;
begin
  perform 1 from timer_state where tournament_id=p_game and status='finished' for update;
  if not found then raise exception 'Турнир ещё идёт' using errcode='PT409'; end if;
  select settled_at into strict settled from game_runs where game_id=p_game for update;
  if settled is not null then return false; end if;
  select data into strict x from tournament_extras where tournament_id=p_game for update;
  if p_patch->'players' is distinct from '[]'::jsonb or
    p_patch#>'{settling,players}' is distinct from coalesce(x->'players','[]'::jsonb) then
    raise exception 'Состав изменился. Повторите завершение' using errcode='PT409';
  end if;
  perform public.accumulate_client_bot_stats(p_game);
  perform public.patch_game_data(p_game,p_patch);
  update game_runs set settled_at=clock_timestamp() where game_id=p_game;
  return true;
end $$;
revoke all on function public.settle_game(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.settle_game(uuid,jsonb) to service_role;
commit;
