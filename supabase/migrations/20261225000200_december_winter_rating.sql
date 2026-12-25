-- A side table can use a regular season's results and bonuses within its own dates.
alter table public.seasons
  add column if not exists rating_source_id uuid references public.seasons(id);

update public.seasons as side
set rating_source_id = main.id
from public.seasons as main
where side.parallel and side.title = 'Декабрь'
  and side.starts_on = date '2026-12-01' and side.ends_on = date '2026-12-31'
  and not main.parallel and main.starts_on = date '2026-12-01'
  and main.title = 'MAJESTIC WINTER SERIES'
  and side.rating_source_id is distinct from main.id;

notify pgrst, 'reload schema';
