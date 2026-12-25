-- All eligible December games, without the regular season's best-ten limit.
insert into public.seasons (title, starts_on, ends_on, counted_games, parallel)
select 'Декабрь', date '2026-12-01', date '2026-12-31', null, true
where not exists (
  select 1 from public.seasons
  where title = 'Декабрь' and starts_on = date '2026-12-01' and parallel
);
