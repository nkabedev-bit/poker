begin;
-- Claim and remove a single knockout in the same transaction as the undo.
-- A simultaneous restore in the player's profile uses the same bounty_log row.
create function public.undo_game_elimination(p_game uuid,p_log uuid,p_victim_progressive numeric)
returns void language plpgsql set search_path=public as $$
declare
  entry bounty_log%rowtype;
  x jsonb;
  progressive boolean;
begin
  perform 1 from timer_state t join tournaments g on g.id=t.tournament_id
    where g.poster_id=p_game and t.status<>'finished' for update of t;
  if not found then raise exception 'Турнир уже завершён' using errcode='PT409'; end if;
  delete from bounty_log where id=p_log and tournament_id=p_game and not cancelled returning * into entry;
  if not found then raise exception 'Вылет уже отменён или отменяется' using errcode='PT409'; end if;
  select data into strict x from tournament_extras where tournament_id=p_game for update;
  if not exists(select from jsonb_array_elements(x->'players') p
      where p->>'id'=entry.eliminated_id::text and (entry.uses_reentry or p->>'status'='eliminated')) then
    raise exception 'Проверьте статус игрока' using errcode='PT409';
  end if;
  progressive:=coalesce(x#>>'{settings,bountyType}'='progressive',false);
  if x#>>'{settings,tournamentFormat}'='shotout' then
    perform cancel_shotout_elimination(p_game,entry.eliminated_id::text,entry.finish_place,entry.killers,
      coalesce(entry.mystery_bounty_points,0),coalesce(entry.uses_reentry,false),null,
      coalesce(entry.reentry_double,false),progressive,p_victim_progressive);
  else
    perform cancel_player_elimination(p_game,entry.eliminated_id::text,entry.finish_place,entry.killers,
      coalesce(entry.mystery_bounty_points,0),coalesce(entry.uses_reentry,false),null,
      coalesce(entry.reentry_double,false),progressive,p_victim_progressive);
  end if;
end $$;
revoke all on function public.undo_game_elimination(uuid,uuid,numeric) from public,anon,authenticated;
grant execute on function public.undo_game_elimination(uuid,uuid,numeric) to service_role;
commit;
