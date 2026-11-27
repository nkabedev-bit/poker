-- Табло гранд финала 28.11.2026: игра, которая идёт параллельно с сайд ивентом.
--
-- Основной турнир (tournaments, timer_state, blind_levels, tournament_extras) остаётся за
-- сайд ивентом: пульт стола и админка ищут его как «первую строку», и вторая строка в
-- tournaments могла бы увести их не в ту игру. Поэтому финал живёт в своей таблице:
-- одна запись со всем табло в jsonb — структура блайндов, игроки, таймер, вылеты.
--
-- Пишет и читает только сервер приложения (service role): пульт финала проверяет вход
-- админа сам, экран открывается по public_token.
--
-- version растёт на каждую запись: пульт пишет только поверх той версии, которую прочёл,
-- поэтому нажатия с телефона и ноутбука одновременно не затирают друг друга.
--
-- Применять вручную ДО выкладки кода. Повторный запуск безопасен. После финала таблицу
-- можно удалить отдельной миграцией вместе с /final.

create table if not exists public.final_board (
  id text primary key,
  public_token text not null unique default encode(gen_random_bytes(24), 'hex'),
  state jsonb not null default '{}'::jsonb,
  version integer not null default 0 check (version >= 0),
  updated_at timestamptz not null default now()
);

alter table public.final_board enable row level security;

revoke all on table public.final_board from anon, authenticated;
grant all on table public.final_board to service_role;

insert into public.final_board (id) values ('grand-final') on conflict (id) do nothing;

notify pgrst, 'reload schema';
