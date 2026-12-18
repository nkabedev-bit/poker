begin;

-- The hall reads this existing public RPC through the server role, including on
-- fresh installations where Supabase's default function grants are absent.
grant execute on function public.get_public_state(text) to service_role;

-- Late registration (202609170001) restored share × total in the undo function.
-- Retain its live place calculation, but use individual prizes as in 202609040005.
do $$
declare
  definition text := pg_get_functiondef(
    'public.cancel_player_elimination(uuid,text,integer,jsonb,numeric,boolean,jsonb,boolean,boolean,numeric)'::regprocedure);
  old_sum text := 'sum((k->>''share'')::numeric * coalesce(p_mystery_points, 0))';
begin
  if position(old_sum in definition) > 0 then
    execute replace(definition, old_sum,
      'sum(coalesce((k->>''mysteryPoints'')::numeric, (k->>''share'')::numeric * coalesce(p_mystery_points, 0)))');
  elsif position('k->>''mysteryPoints''' in definition) = 0 then
    raise exception 'Проверьте расчёт очков в cancel_player_elimination';
  end if;
end $$;

-- Every winner on a log row belongs to the same run, including split knockouts.
create index if not exists bounty_log_screen_session on public.bounty_log
  (tournament_id, (killers #>> '{0,screenCard,session}')) where not cancelled;

create or replace function public.record_screen_elimination(
  tid uuid, victim uuid, winners jsonb, bb numeric, deck jsonb, session_start text,
  request_id text, admin_id bigint, reentry boolean, doubled boolean
) returns jsonb language plpgsql set search_path = '' as $$
declare
  snapshot jsonb;
  victim_name text;
  k jsonb;
  seated jsonb;
  pass_account uuid;
  win jsonb;
  paid jsonb := '[]';
  used jsonb;
  result jsonb;
  entry public.bounty_log;
  chips numeric;
  pts numeric;
  total_pts numeric := 0;
begin
  -- Same lock order as game start. Selection, balance changes and log commit together.
  perform 1 from public.timer_state where tournament_id = tid and status in ('running','paused','break') for update;
  if not found then raise exception 'Сначала запустите турнир' using errcode='PT409'; end if;
  select data into snapshot from public.tournament_extras where tournament_id = tid for update;
  if session_start is null or snapshot #>> '{settings,sheetsSessionStartedAt}' is distinct from session_start
    or snapshot #>> '{settings,bountyType}' is distinct from 'mystery'
    or snapshot #>> '{settings,isBounty}' is distinct from 'true'
    or snapshot #>> '{settings,mysteryScreen,enabled}' is distinct from 'true'
    or snapshot #> '{settings,mysteryScreen,prizes}' is distinct from deck then
    raise exception 'Настройки Mystery Bounty изменились. Обновите список игроков.' using errcode='PT409';
  end if;

  select * into entry from public.bounty_log where tournament_id = tid and not cancelled and
    (client_request_id = request_id or (eliminated_id = victim and recorded_at >= now() - interval '30 seconds'))
    limit 1;
  if found then return jsonb_build_object('duplicate',true,'elimination',to_jsonb(entry)); end if;
  select p->>'name' into victim_name from jsonb_array_elements(snapshot->'players') p
    where p->>'id' = victim::text and p->>'status' = 'active';
  if not found or coalesce(jsonb_array_length(winners),0) = 0 then
    raise exception 'Проверьте участников выбивания' using errcode='PT409';
  end if;

  select coalesce(jsonb_object_agg(prize_id,n),'{}') into used from (
    select item #>> '{screenCard,id}' prize_id, count(*) n
    from public.bounty_log l cross join lateral jsonb_array_elements(l.killers) item
    where l.tournament_id = tid and not l.cancelled
      and l.killers #>> '{0,screenCard,session}' = session_start group by 1
  ) counts;

  for k in select value from jsonb_array_elements(winners) loop
    select p into seated from jsonb_array_elements(snapshot->'players') p
      where p->>'id' = k->>'id' and p->>'status' = 'active';
    if not found or k->>'id' = victim::text or paid @> jsonb_build_array(jsonb_build_object('id',k->>'id')) then
      raise exception 'Проверьте, кто выбил игрока' using errcode='PT409';
    end if;
    -- The minimum of independent exponential times wins with probability weight / sum.
    select r into win from jsonb_array_elements(deck) r
      where (r->>'weight')::int > 0 and (r->>'limit' is null or
        coalesce((used->>(r->>'id'))::int,0) < (r->>'limit')::int)
      order by -ln(1-random()) / nullif((r->>'weight')::int,0) limit 1;
    if not found then
      raise exception 'Не хватает призов. Увеличьте лимиты или переключитесь на физическую колоду.' using errcode='PT409';
    end if;
    used := used || jsonb_build_object(win->>'id',coalesce((used->>(win->>'id'))::int,0)+1);
    if win->>'kind' = 'bigBlinds' and coalesce(bb,0) <= 0 then
      raise exception 'Не задан большой блайнд' using errcode='PT409';
    end if;
    chips := case when win->>'kind' = 'bigBlinds' then bb * (win->>'amount')::int else 0 end;
    pts := case when win->>'kind' = 'points' then (win->>'amount')::int else 0 end;
    total_pts := total_pts + pts;
    pass_account := null;
    if win->>'kind' = 'pass' then
      -- A guest gets the pass at the desk. A nickname alone never identifies an account.
      update public.client_bot_users set free_entries = coalesce(free_entries,0) + (win->>'amount')::int
        where case when seated->>'accountId' is not null then id = (seated->>'accountId')::uuid
                   else telegram_id = (seated->>'telegramId')::bigint end
        returning id into pass_account;
    end if;
    paid := paid || jsonb_build_object('id',k->>'id','name',seated->>'name',
      'share',1::numeric / jsonb_array_length(winners),
      'bountyChips',chips,'mysteryPoints',pts,'prizeLabel',win->>'label',
      'screenCard',(win - 'weight' - 'limit') || jsonb_build_object('session',session_start,'passAccountId',pass_account));
  end loop;

  if snapshot #>> '{settings,tournamentFormat}' = 'shotout' then
    result := public.record_shotout_elimination(tid,victim::text,paid,0,total_pts,reentry,true,doubled,false);
  else
    result := public.record_player_elimination(tid,victim::text,paid,0,total_pts,reentry,true,doubled,false);
  end if;
  insert into public.bounty_log(tournament_id,eliminated_id,eliminated_name,finish_place,
    bounty_split,client_request_id,killers,mystery_bounty_points,players_before,players_after,
    recorded_by,uses_reentry,reentry_double)
  values(tid,victim,victim_name,(result->>'finishPlace')::int,jsonb_array_length(paid)>1,
    request_id,paid,total_pts,snapshot->'players',result->'players',admin_id,reentry,doubled)
  returning * into entry;
  return result || jsonb_build_object('elimination',to_jsonb(entry));
end $$;
revoke all on function public.record_screen_elimination from public, anon, authenticated;
grant execute on function public.record_screen_elimination to service_role;

-- Both undo paths claim the log under the draw lock. Changing an exit to re-entry
-- keeps the original cards, pass credits and quota, even if the deck was edited.
create or replace function public.undo_screen_elimination(tid uuid, log_id uuid, restore_mode text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  entry public.bounty_log;
  snapshot jsonb;
  roster jsonb;
  card jsonb;
  replay jsonb;
  shotout boolean;
begin
  perform 1 from public.timer_state where tournament_id = tid and status in ('running','paused','break') for update;
  if not found then raise exception 'Турнир уже завершён' using errcode='PT409'; end if;
  select data into snapshot from public.tournament_extras where tournament_id = tid for update;
  select * into entry from public.bounty_log
    where id = log_id and tournament_id = tid and not cancelled for update;
  if not found or entry.killers #>> '{0,screenCard,session}' is null
    or entry.killers #>> '{0,screenCard,session}' is distinct from snapshot #>> '{settings,sheetsSessionStartedAt}'
    or restore_mode not in ('none','single','double')
    or not exists(select from jsonb_array_elements(snapshot->'players') p
      where p->>'id'=entry.eliminated_id::text and (entry.uses_reentry or p->>'status'='eliminated')) then
    raise exception 'Проверьте статус игрока и турнир. Возможно, вылет уже отменён.' using errcode='PT409';
  end if;
  shotout := snapshot #>> '{settings,tournamentFormat}' = 'shotout';
  if shotout then
    roster := public.cancel_shotout_elimination(tid,entry.eliminated_id::text,entry.finish_place,
      entry.killers,entry.mystery_bounty_points,entry.uses_reentry,null,entry.reentry_double,false,0);
  else
    roster := public.cancel_player_elimination(tid,entry.eliminated_id::text,entry.finish_place,
      entry.killers,entry.mystery_bounty_points,entry.uses_reentry,null,entry.reentry_double,false,0);
  end if;
  if restore_mode = 'none' then
    for card in select k->'screenCard' from jsonb_array_elements(entry.killers) k
      where k #>> '{screenCard,passAccountId}' is not null loop
      update public.client_bot_users set free_entries = free_entries - (card->>'amount')::int
        where id = (card->>'passAccountId')::uuid and free_entries >= (card->>'amount')::int;
      if not found then
        raise exception 'Проходка уже использована. Сначала верните её на баланс игрока.' using errcode='PT409';
      end if;
    end loop;
    delete from public.bounty_log where id = log_id;
    return roster;
  end if;
  if entry.uses_reentry then raise exception 'Ре-энтри уже оформлен' using errcode='PT409'; end if;
  if shotout then
    replay := public.record_shotout_elimination(tid,entry.eliminated_id::text,entry.killers,0,
      entry.mystery_bounty_points,true,true,restore_mode='double',false);
  else
    replay := public.record_player_elimination(tid,entry.eliminated_id::text,entry.killers,0,
      entry.mystery_bounty_points,true,true,restore_mode='double',false);
  end if;
  update public.bounty_log set uses_reentry = true, reentry_double = restore_mode='double',
    finish_place = null, players_before = roster, players_after = replay->'players' where id = log_id;
  return replay->'players';
end $$;
revoke all on function public.undo_screen_elimination from public, anon, authenticated;
grant execute on function public.undo_screen_elimination to service_role;
notify pgrst,'reload schema';
commit;
