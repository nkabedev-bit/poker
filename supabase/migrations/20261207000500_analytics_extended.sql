-- Extended club analytics RPCs: attendance & retention, revenue & cash, signups & cancellations.

create function public.analytics_attendance_entries(p_from timestamptz, p_to timestamptz)
returns table (
  account_id uuid,
  player_name text,
  game_start timestamptz,
  game_title text,
  place integer,
  knockouts numeric,
  rebuys integer,
  early boolean,
  career_game_number integer,
  next_game_start timestamptz
)
language sql stable set search_path = ''
as $$
  with raw as (
    select
      coalesce(r.battle_pass_account_id, c.id) as account_id,
      coalesce(
        coalesce(r.battle_pass_account_id, c.id)::text,
        'name:' || lower(btrim(r.player_name))
      ) as player_key,
      r.started_at,
      coalesce(nullif(btrim(r.title), ''), 'Турнир') as game_title,
      r.place,
      greatest(coalesce(r.knockouts, 0), 0) as knockouts,
      coalesce(r.rebuys, 0) as rebuys,
      coalesce(r.battle_pass_early, false) as early,
      nullif(btrim(r.player_name), '') as raw_name
    from public.tournament_results r
    left join public.client_bot_users c on c.telegram_id = r.telegram_id
    where r.source = 'app'
  ), games as (
    select
      player_key,
      account_id,
      started_at,
      coalesce(max(nullif(game_title, 'Турнир')), 'Турнир') as game_title,
      min(place) as place,
      sum(knockouts) as knockouts,
      sum(rebuys)::integer as rebuys,
      bool_or(early) as early,
      max(raw_name) as raw_name
    from raw
    group by player_key, account_id, started_at
  ), history as (
    select
      g.*,
      row_number() over (partition by g.player_key order by g.started_at)::integer as career_game_number,
      lead(g.started_at) over (partition by g.player_key order by g.started_at) as next_game_start
    from games g
  )
  select
    h.account_id,
    coalesce(nullif(btrim(u.display_name), ''), h.raw_name, 'Без имени') as player_name,
    h.started_at as game_start,
    h.game_title,
    h.place,
    h.knockouts,
    h.rebuys,
    h.early,
    h.career_game_number,
    h.next_game_start
  from history h
  left join public.client_bot_users u on u.id = h.account_id
  where h.started_at >= p_from and h.started_at < p_to
  order by h.started_at desc, h.place asc nulls last, player_name asc
$$;

create function public.analytics_attendance_lapsed(
  p_as_of timestamptz,
  p_min_games integer default 3,
  p_inactive_days integer default 14
)
returns table (
  account_id uuid,
  player_name text,
  total_games integer,
  last_game_start timestamptz,
  days_since_last integer
)
language sql stable set search_path = ''
as $$
  with player_games as (
    select
      coalesce(r.battle_pass_account_id, c.id) as account_id,
      r.started_at
    from public.tournament_results r
    left join public.client_bot_users c on c.telegram_id = r.telegram_id
    where r.source = 'app'
      and r.started_at <= p_as_of
  ), aggregated as (
    select
      pg.account_id,
      count(distinct pg.started_at)::integer as total_games,
      max(pg.started_at) as last_game_start
    from player_games pg
    where pg.account_id is not null
    group by pg.account_id
    having count(distinct pg.started_at) >= p_min_games
      and max(pg.started_at) < p_as_of - make_interval(days => p_inactive_days)
      and max(pg.started_at) >= p_as_of - interval '180 days'
  )
  select
    a.account_id,
    coalesce(nullif(btrim(u.display_name), ''), 'Без имени') as player_name,
    a.total_games,
    a.last_game_start,
    floor(extract(epoch from (p_as_of - a.last_game_start)) / 86400.0)::integer as days_since_last
  from aggregated a
  join public.client_bot_users u on u.id = a.account_id
  order by a.total_games desc, a.last_game_start desc
$$;

create function public.analytics_revenue_entries(p_from timestamptz, p_to timestamptz)
returns table (
  id uuid,
  account_id uuid,
  player_name text,
  game_start timestamptz,
  game_title text,
  ticket_type text,
  free_entry boolean,
  free_reason text,
  tier text,
  ticket_sum integer,
  reentries_count integer,
  reentries_sum integer,
  double_reentries_count integer,
  double_reentries_sum integer,
  addons_count integer,
  addons_sum integer,
  total_sum integer,
  paid boolean,
  payment_method text,
  paid_at timestamptz
)
language sql stable set search_path = ''
as $$
  select
    f.id,
    f.account_id,
    coalesce(nullif(btrim(u.display_name), ''), nullif(btrim(f.player_name), ''), 'Без имени') as player_name,
    f.game_started_at as game_start,
    coalesce(nullif(btrim(f.game_title), ''), 'Турнир') as game_title,
    f.ticket_type,
    f.free_entry,
    f.free_reason,
    f.tier,
    f.ticket_sum,
    f.reentries_count,
    f.reentries_sum,
    f.double_reentries_count,
    f.double_reentries_sum,
    f.addons_count,
    f.addons_sum,
    f.total_sum,
    f.paid,
    f.payment_method,
    f.paid_at
  from public.tournament_finances f
  left join public.client_bot_users u on u.id = f.account_id
  where f.game_started_at >= p_from and f.game_started_at < p_to
  order by f.game_started_at desc, f.total_sum desc, player_name asc
$$;

create function public.analytics_signup_events(p_from timestamptz, p_to timestamptz)
returns table (
  event_id uuid,
  game_start timestamptz,
  game_title text,
  max_players integer,
  buy_in integer,
  signed_up integer,
  seated integer,
  no_show integer,
  cancelled integer,
  waitlist integer,
  reserved integer,
  duo_count integer,
  pass_count integer
)
language sql stable set search_path = ''
as $$
  select
    e.id as event_id,
    e.starts_at as game_start,
    coalesce(nullif(btrim(e.title), ''), 'Турнир') as game_title,
    e.max_players,
    e.buy_in,
    count(*) filter (where s.status = 'signed_up')::integer as signed_up,
    count(*) filter (where s.status = 'seated')::integer as seated,
    count(*) filter (where s.status = 'no_show')::integer as no_show,
    count(*) filter (where s.status = 'cancelled')::integer as cancelled,
    count(*) filter (where s.status = 'waitlist')::integer as waitlist,
    count(*) filter (where s.status = 'reserved')::integer as reserved,
    count(*) filter (where s.ticket_type in ('duo', 'duo_plus_one') and s.status <> 'cancelled')::integer as duo_count,
    count(*) filter (where s.use_pass = 'regular' and s.status <> 'cancelled')::integer as pass_count
  from public.tournament_events e
  left join public.event_signups s on s.event_id = e.id
  where e.starts_at >= p_from and e.starts_at < p_to
  group by e.id
  order by e.starts_at desc
$$;

create function public.analytics_signup_entries(p_from timestamptz, p_to timestamptz)
returns table (
  id uuid,
  event_id uuid,
  game_start timestamptz,
  game_title text,
  account_id uuid,
  player_name text,
  status text,
  ticket_type text,
  use_pass text,
  created_at timestamptz,
  updated_at timestamptz
)
language sql stable set search_path = ''
as $$
  select
    s.id,
    s.event_id,
    e.starts_at as game_start,
    coalesce(nullif(btrim(e.title), ''), 'Турнир') as game_title,
    s.user_id as account_id,
    coalesce(nullif(btrim(u.display_name), ''), 'Без имени') as player_name,
    s.status,
    s.ticket_type,
    s.use_pass,
    s.created_at,
    s.updated_at
  from public.event_signups s
  join public.tournament_events e on e.id = s.event_id
  left join public.client_bot_users u on u.id = s.user_id
  where e.starts_at >= p_from and e.starts_at < p_to
  order by e.starts_at desc, s.created_at desc
$$;

create function public.analytics_signup_cancellations(p_from timestamptz, p_to timestamptz)
returns table (
  id uuid,
  event_id uuid,
  game_start timestamptz,
  game_title text,
  account_id uuid,
  player_name text,
  cancelled_at timestamptz,
  hours_before_start numeric
)
language sql stable set search_path = ''
as $$
  select
    sc.id,
    sc.event_id,
    sc.event_starts_at as game_start,
    coalesce(nullif(btrim(sc.event_title), ''), 'Турнир') as game_title,
    sc.user_id as account_id,
    coalesce(nullif(btrim(u.display_name), ''), 'Без имени') as player_name,
    sc.cancelled_at,
    case
      when sc.event_starts_at is not null
        then round((extract(epoch from (sc.event_starts_at - sc.cancelled_at)) / 3600.0)::numeric, 1)
      else null
    end as hours_before_start
  from public.signup_cancellations sc
  left join public.client_bot_users u on u.id = sc.user_id
  where coalesce(sc.event_starts_at, sc.cancelled_at) >= p_from
    and coalesce(sc.event_starts_at, sc.cancelled_at) < p_to
  order by sc.cancelled_at desc
$$;

revoke execute on function
  public.analytics_attendance_entries(timestamptz, timestamptz),
  public.analytics_attendance_lapsed(timestamptz, integer, integer),
  public.analytics_revenue_entries(timestamptz, timestamptz),
  public.analytics_signup_events(timestamptz, timestamptz),
  public.analytics_signup_entries(timestamptz, timestamptz),
  public.analytics_signup_cancellations(timestamptz, timestamptz)
  from public, anon, authenticated;

grant execute on function
  public.analytics_attendance_entries(timestamptz, timestamptz),
  public.analytics_attendance_lapsed(timestamptz, integer, integer),
  public.analytics_revenue_entries(timestamptz, timestamptz),
  public.analytics_signup_events(timestamptz, timestamptz),
  public.analytics_signup_entries(timestamptz, timestamptz),
  public.analytics_signup_cancellations(timestamptz, timestamptz)
  to service_role;
