-- Снимки финансов турниров: сколько и за что заплатил каждый игрок за вечер.
--
-- В tournament_extras оплаты и начисления живут только во время игры и час в settling,
-- после чего следующая игра их перезаписывает (в player_debts уходят лишь долги).
-- При финише турнира сюда сохраняется полный финансовый снимок по каждому игроку,
-- а отметки оплаты во время settling обновляют соответствующие строки.

create table if not exists public.tournament_finances (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid references public.tournaments(id) on delete set null,
  event_id uuid references public.tournament_events(id) on delete set null,
  game_started_at timestamptz not null,
  game_title text not null default '',
  account_id uuid references public.client_bot_users(id) on delete set null,
  player_name text not null,
  ticket_type text not null default 'regular'
    check (ticket_type in ('regular', 'duo', 'free', 'discount50')),
  free_entry boolean not null default false,
  free_reason text
    check (free_reason is null or free_reason in ('first_game', 'free_pass', 'waived', 'owner')),
  tier text,
  ticket_sum integer not null default 0 check (ticket_sum >= 0),
  reentries_count integer not null default 0 check (reentries_count >= 0),
  reentries_sum integer not null default 0 check (reentries_sum >= 0),
  double_reentries_count integer not null default 0 check (double_reentries_count >= 0),
  double_reentries_sum integer not null default 0 check (double_reentries_sum >= 0),
  addons_count integer not null default 0 check (addons_count >= 0),
  addons_sum integer not null default 0 check (addons_sum >= 0),
  total_sum integer not null default 0 check (total_sum >= 0),
  paid boolean not null default false,
  payment_method text
    check (payment_method is null or payment_method in ('transfer', 'card', 'cash')),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (game_started_at, player_name)
);

create index if not exists tournament_finances_started_at_idx
  on public.tournament_finances (game_started_at desc);

create index if not exists tournament_finances_account_idx
  on public.tournament_finances (account_id);

drop trigger if exists tournament_finances_touch_updated_at on public.tournament_finances;
create trigger tournament_finances_touch_updated_at
before update on public.tournament_finances
for each row execute function public.touch_updated_at();

alter table public.tournament_finances enable row level security;

-- Читает и пишет только сервер приложения.
revoke all on table public.tournament_finances from anon, authenticated;
grant all on table public.tournament_finances to service_role;
