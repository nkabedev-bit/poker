alter table public.client_bot_users drop constraint if exists client_bot_users_plate_form_known;
alter table public.client_bot_users add constraint client_bot_users_plate_form_known check (plate_form in (
  'button', 'bluff', 'flop', 'all_in', 'chip_leader', 'straight', 'satellite', 'quads', 'gatsby',
  'jackpot', 'nuts', 'triumph', 'royal_flush', 'apc', 'apc_second',
  'championship', 'championship_finalist', 'championship_captain',
  'ludoplate', 'ludoplate_gold', 'ludoplate_fire', 'ludoplate_neon', 'ludoplate_goblin'
));

comment on constraint client_bot_users_plate_form_known on public.client_bot_users is
  'Known player plate designs; all ludoplate variants are unlocked by an active Lucky Wheel plate win.';
