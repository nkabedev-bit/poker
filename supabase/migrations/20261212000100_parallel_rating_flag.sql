-- Allow a rating game to count for the regular season (e.g. Winter Series) while
-- staying excluded from parallel seasons (e.g. APC qualifier) that collect games by date.

alter table public.tournament_results
  add column if not exists counts_for_parallel_rating boolean not null default true;

notify pgrst, 'reload schema';
