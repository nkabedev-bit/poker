-- Запись на игру по расписанию и игра не для топа рейтинга.
--
-- Сателлит к финалу сезона: афиша висит заранее, а записаться можно только с назначенного
-- часа — до него на экране игры написано, когда откроется запись. И записаться могут лишь
-- те, кто не проходит в финал по рейтингу: топ-N сезона клуб на такую игру не пускает.
--
-- signup_opens_at — с этого момента открыты запись и лист ожидания. NULL — сразу.
-- season_top_excluded — сколько первых мест рейтинга сезона не могут записаться. Место
-- смотрится в момент нажатия «Записаться», по той же таблице, что на экране рейтинга.
-- NULL — записаться может любой.
--
-- Админ записывает и сажает за стойкой кого решит: эти колонки касаются только записи
-- самого игрока в приложении.
--
-- Применять вручную ДО выкладки кода: приложение читает обе колонки в каждой афише.
-- Повторный запуск безопасен.

alter table public.tournament_events
  add column if not exists signup_opens_at timestamptz,
  add column if not exists season_top_excluded integer;

alter table public.tournament_events
  drop constraint if exists tournament_events_season_top_excluded_range;

alter table public.tournament_events
  add constraint tournament_events_season_top_excluded_range
    check (season_top_excluded between 1 and 100);

comment on column public.tournament_events.signup_opens_at is
  'С этого момента игроки могут записаться и встать в лист ожидания. NULL — сразу после публикации.';

comment on column public.tournament_events.season_top_excluded is
  'Первые N мест рейтинга текущего сезона не могут записаться на игру (сателлит к финалу). NULL — открыто всем.';

-- PostgREST должен увидеть новые колонки.
notify pgrst, 'reload schema';
