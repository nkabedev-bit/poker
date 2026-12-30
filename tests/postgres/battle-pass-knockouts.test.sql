begin;
do $$
declare
  player uuid := gen_random_uuid();
  new_week timestamptz := '2026-12-28 12:00:00+03';
  old_week timestamptz := new_week - interval '168 hours';
  earned text[];
begin
  insert into public.client_bot_users(id, telegram_id, chat_id) values (player, -280012, -280012);
  insert into public.tournament_results(battle_pass_account_id, started_at, played_on, player_name, knockouts)
  select player, game_start, (game_start at time zone 'Europe/Moscow')::date, player::text, amount
  from (values
    (new_week - interval '1 minute', 6),
    (new_week, 1.5),
    (new_week + interval '1 day', 0.5),
    (new_week + interval '2 days', 2),
    (new_week + interval '3 days', 2)
  ) as games(game_start, amount);

  select tasks into earned from public.battle_pass_progress(old_week) where account_id = player;
  assert earned = array['knockouts-3', 'knockouts-6'];

  select tasks into earned from public.battle_pass_progress(new_week) where account_id = player;
  assert earned = array['knockouts-2', 'knockouts-4', 'knockouts-6', 'visits-2', 'visits-4'];

  assert (select array_agg(result_value order by game_start) = array[2, 4, 6]::numeric[]
    from public.analytics_battle_pass_tasks(new_week, new_week + interval '168 hours')
    where account_id = player and task_id like 'knockouts-%');
  assert (select array_agg(completed order by game_start) = array[false, false, true, true]
    from public.analytics_battle_pass_task_progress(new_week, new_week + interval '168 hours', 'knockouts-4')
    where account_id = player);
end;
$$;
rollback;
