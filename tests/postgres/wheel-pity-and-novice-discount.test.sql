begin;

-- Setup runs as the migration/admin role inside a rolled-back transaction;
-- spin_lucky_wheel and its helpers are exercised under service_role below.
do $$
declare
  novice_0 uuid := '00000000-0000-4000-8000-000000000001';
  novice_4 uuid := '00000000-0000-4000-8000-000000000002';
  regular_5 uuid := '00000000-0000-4000-8000-000000000003';
  pity_player uuid := '00000000-0000-4000-8000-000000000004';
  pity_capped uuid := '00000000-0000-4000-8000-000000000005';
  pity_repeat_mix uuid := '00000000-0000-4000-8000-000000000006';
  i integer;
  base_time timestamptz := now() - interval '2 hours';
begin
  -- Clear current month and current wheel week draws inside this rolled-back test
  -- transaction so stock assertions do not depend on live club activity.
  delete from public.lucky_wheel_draws
  where created_at >= least(
    date_trunc('month', now() at time zone 'Europe/Moscow') at time zone 'Europe/Moscow',
    public.battle_pass_week(now())
  );

  insert into public.client_bot_users (id, telegram_id, chat_id, display_name) values
    (novice_0, -990001, -990001, 'TestNovice0'),
    (novice_4, -990002, -990002, 'TestNovice4'),
    (regular_5, -990003, -990003, 'TestRegular5'),
    (pity_player, -990004, -990004, 'TestPityPlayer'),
    (pity_capped, -990005, -990005, 'TestPityCapped'),
    (pity_repeat_mix, -990006, -990006, 'TestPityRepeatMix');

  -- Grant 15 spins to each test account via battle_pass_rewards milestone=3.
  for i in 1..15 loop
    insert into public.battle_pass_rewards (account_id, week_start, milestone, player_name)
    values
      (novice_0, timestamptz '2026-12-07 12:00:00+03' + (i * interval '168 hours'), 3, 'TestNovice0'),
      (novice_4, timestamptz '2026-12-07 12:00:00+03' + (i * interval '168 hours'), 3, 'TestNovice4'),
      (regular_5, timestamptz '2026-12-07 12:00:00+03' + (i * interval '168 hours'), 3, 'TestRegular5'),
      (pity_player, timestamptz '2026-12-07 12:00:00+03' + (i * interval '168 hours'), 3, 'TestPityPlayer'),
      (pity_capped, timestamptz '2026-12-07 12:00:00+03' + (i * interval '168 hours'), 3, 'TestPityCapped'),
      (pity_repeat_mix, timestamptz '2026-12-07 12:00:00+03' + (i * interval '168 hours'), 3, 'TestPityRepeatMix');
  end loop;

  -- Give novice_4 exactly 4 distinct games across different matching paths:
  -- 2 by battle_pass_account_id, 1 by telegram_id, 1 by old nickname via nickname_changes (plus a duplicate of game 1).
  insert into public.nickname_changes (user_id, old_name, new_name)
  values (novice_4, 'TestNovice4Old', 'TestNovice4');
  insert into public.tournament_results (battle_pass_account_id, telegram_id, started_at, played_on, player_name, source) values
    (novice_4, null, timestamptz '2026-12-02 18:00:00+03', date '2026-12-02', 'TestNovice4', 'app'),
    (novice_4, null, timestamptz '2026-12-02 18:00:00+03', date '2026-12-02', 'TestNovice4_dup', 'app'),
    (novice_4, null, timestamptz '2026-12-03 18:00:00+03', date '2026-12-03', 'TestNovice4', 'app'),
    (null, -990002, timestamptz '2026-12-04 18:00:00+03', date '2026-12-04', 'TestNovice4', 'app'),
    (null, null, timestamptz '2026-12-05 18:00:00+03', date '2026-12-05', 'TestNovice4Old', 'import');

  -- Give regular_5, pity_player, pity_capped, pity_repeat_mix 5 games (not novice).
  for i in 1..5 loop
    insert into public.tournament_results (battle_pass_account_id, started_at, played_on, player_name, source)
    values
      (regular_5, timestamptz '2026-12-01 18:00:00+03' + (i * interval '1 day'), date '2026-12-01' + i, 'TestRegular5', 'app'),
      (pity_player, timestamptz '2026-12-01 18:00:00+03' + (i * interval '1 day'), date '2026-12-01' + i, 'TestPityPlayer', 'app'),
      (pity_capped, timestamptz '2026-12-01 18:00:00+03' + (i * interval '1 day'), date '2026-12-01' + i, 'TestPityCapped', 'app'),
      (pity_repeat_mix, timestamptz '2026-12-01 18:00:00+03' + (i * interval '1 day'), date '2026-12-01' + i, 'TestPityRepeatMix', 'app');
  end loop;

  -- Seed 4 prior predictions for pity_player.
  for i in 1..4 loop
    insert into public.lucky_wheel_draws (account_id, player_name, request_id, prize, created_at)
    values (pity_player, 'TestPityPlayer', gen_random_uuid(), 'joke', base_time + (i * interval '1 minute'));
  end loop;

  -- Seed 3 jokes + 1 repeat + 2 jokes for pity_repeat_mix (5 predictions since last win).
  insert into public.lucky_wheel_draws (account_id, player_name, request_id, prize, created_at) values
    (pity_repeat_mix, 'TestPityRepeatMix', gen_random_uuid(), 'joke', base_time + interval '1 minute'),
    (pity_repeat_mix, 'TestPityRepeatMix', gen_random_uuid(), 'joke', base_time + interval '2 minutes'),
    (pity_repeat_mix, 'TestPityRepeatMix', gen_random_uuid(), 'joke', base_time + interval '3 minutes'),
    (pity_repeat_mix, 'TestPityRepeatMix', gen_random_uuid(), 'repeat', base_time + interval '4 minutes'),
    (pity_repeat_mix, 'TestPityRepeatMix', gen_random_uuid(), 'joke', base_time + interval '5 minutes'),
    (pity_repeat_mix, 'TestPityRepeatMix', gen_random_uuid(), 'joke', base_time + interval '6 minutes');

  -- Seed an active plate followed by 6 predictions for pity_capped.
  insert into public.lucky_wheel_draws (account_id, player_name, request_id, prize, created_at)
  values (pity_capped, 'TestPityCapped', gen_random_uuid(), 'plate', base_time);
  for i in 1..6 loop
    insert into public.lucky_wheel_draws (account_id, player_name, request_id, prize, created_at)
    values (pity_capped, 'TestPityCapped', gen_random_uuid(), 'joke', base_time + (i * interval '1 minute'));
  end loop;
end;
$$;

set local role service_role;

do $$
declare
  novice_0 uuid := '00000000-0000-4000-8000-000000000001';
  novice_4 uuid := '00000000-0000-4000-8000-000000000002';
  regular_5 uuid := '00000000-0000-4000-8000-000000000003';
  pity_player uuid := '00000000-0000-4000-8000-000000000004';
  pity_capped uuid := '00000000-0000-4000-8000-000000000005';
  pity_repeat_mix uuid := '00000000-0000-4000-8000-000000000006';
  res jsonb;
  i integer;
begin
  -- Verify game counting helper under service_role.
  assert public.lucky_wheel_player_games(novice_0) = 0;
  assert public.lucky_wheel_player_games(novice_4) = 4;
  assert public.lucky_wheel_player_games(regular_5) = 5;

  -- Verify weight totals and novice discount boost (12% vs 4%).
  assert (select sum(weight) from public.lucky_wheel_prize_weights(false)) = 10000;
  assert (select sum(weight) from public.lucky_wheel_prize_weights(true)) = 10000;
  assert (select weight from public.lucky_wheel_prize_weights(false) where prize = 'discount') = 400;
  assert (select weight from public.lucky_wheel_prize_weights(true) where prize = 'discount') = 1200;
  assert (select weight from public.lucky_wheel_prize_weights(false) where prize = 'joke') = 6820;
  assert (select weight from public.lucky_wheel_prize_weights(true) where prize = 'joke') = 6020;

  -- Roll 1000: regular -> 'deck', novice -> 'discount'.
  res := public.spin_lucky_wheel(novice_0, gen_random_uuid(), 1000);
  assert res->>'prize' = 'discount', '0-game novice should win discount at roll 1000, got: ' || (res->>'prize');

  -- Roll 1499: 4-game novice -> 'discount'.
  res := public.spin_lucky_wheel(novice_4, gen_random_uuid(), 1499);
  assert res->>'prize' = 'discount', '4-game novice should win discount at roll 1499, got: ' || (res->>'prize');

  -- Roll 1000: 5-game regular -> 'deck'.
  res := public.spin_lucky_wheel(regular_5, gen_random_uuid(), 1000);
  assert res->>'prize' = 'deck', '5-game regular should get deck at roll 1000, got: ' || (res->>'prize');

  -- Roll 1500: novice -> 'socks' (other prizes keep exact relative sizes).
  res := public.spin_lucky_wheel(novice_0, gen_random_uuid(), 1500);
  assert res->>'prize' = 'socks', 'novice roll 1500 should be socks, got: ' || (res->>'prize');

  -- Verify novice hitting pity also receives the boosted discount weight (1200 out of 3180 eligible).
  -- Give novice_0 5 predictions in a row, then roll 3500:
  --   Regular eligible weights: pass(300), discount(400) -> 700/2380 (~29.4%), roll 3500 -> socks.
  --   Novice eligible weights:  pass(300), discount(1200) -> 1500/3180 (~47.2%), roll 3500 -> (3500*3180)/10000 = 1113 -> 'discount'!
  for i in 1..5 loop
    res := public.spin_lucky_wheel(novice_0, gen_random_uuid(), 9999);
    assert res->>'prize' = 'joke';
  end loop;
  assert public.lucky_wheel_prediction_streak(novice_0) = 5;
  res := public.spin_lucky_wheel(novice_0, gen_random_uuid(), 3500);
  assert res->>'prize' = 'discount', 'novice pity roll 3500 should get boosted discount, got: ' || (res->>'prize');

  -- Pity does NOT trigger after 4 predictions (roll 9999 -> 'joke').
  assert public.lucky_wheel_prediction_streak(pity_player) = 4;
  res := public.spin_lucky_wheel(pity_player, gen_random_uuid(), 9999);
  assert res->>'prize' = 'joke', '4 prior predictions should not trigger pity, got: ' || (res->>'prize');

  -- After the 5th prediction, next spin MUST win a non-joke, non-repeat prize even at roll 9999.
  assert public.lucky_wheel_prediction_streak(pity_player) = 5;
  res := public.spin_lucky_wheel(pity_player, gen_random_uuid(), 9999);
  assert (res->>'prize') not in ('joke', 'repeat'),
    '5 prior predictions must guarantee non-joke/non-repeat prize, got: ' || (res->>'prize');

  -- Streak resets after a real win.
  assert public.lucky_wheel_prediction_streak(pity_player) = 0;
  res := public.spin_lucky_wheel(pity_player, gen_random_uuid(), 9999);
  assert res->>'prize' = 'joke', 'streak should reset after a win, got: ' || (res->>'prize');

  -- Repeat draws do not break the prediction drought, and pity never awards 'repeat'.
  assert public.lucky_wheel_prediction_streak(pity_repeat_mix) = 5;
  res := public.spin_lucky_wheel(pity_repeat_mix, gen_random_uuid(), 2500);
  assert (res->>'prize') not in ('joke', 'repeat'),
    'pity must never yield repeat or joke, got: ' || (res->>'prize');

  -- Exhaust all weekly caps, then verify pity with active plate falls back to 'track'.
  for i in 1..4 loop
    insert into public.lucky_wheel_draws (account_id, player_name, request_id, prize, created_at) values
      (null, 'CapFill', gen_random_uuid(), 'pass', now() - interval '10 minutes'),
      (null, 'CapFill', gen_random_uuid(), 'discount', now() - interval '10 minutes'),
      (null, 'CapFill', gen_random_uuid(), 'socks', now() - interval '10 minutes'),
      (null, 'CapFill', gen_random_uuid(), 'deck', now() - interval '10 minutes'),
      (null, 'CapFill', gen_random_uuid(), 'shirt', now() - interval '10 minutes'),
      (null, 'CapFill', gen_random_uuid(), 'hoodie', now() - interval '10 minutes');
  end loop;
  assert public.lucky_wheel_prediction_streak(pity_capped) = 6;
  res := public.spin_lucky_wheel(pity_capped, gen_random_uuid(), 0);
  assert res->>'prize' = 'track',
    'when all capped prizes are exhausted and plate is active, pity must award track, got: ' || (res->>'prize');
end;
$$;
rollback;
