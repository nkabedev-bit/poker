create table public.lucky_wheel_reviews (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.client_bot_users(id) on delete cascade,
  screenshot text,
  screenshot_hash text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  check (screenshot is null or length(screenshot) <= 2000000),
  check (status <> 'pending' or screenshot is not null)
);

create unique index lucky_wheel_reviews_active_account_idx on public.lucky_wheel_reviews (account_id)
  where status in ('pending', 'approved');
create unique index lucky_wheel_reviews_active_screenshot_idx on public.lucky_wheel_reviews (screenshot_hash)
  where status in ('pending', 'approved');
create index lucky_wheel_reviews_pending_idx on public.lucky_wheel_reviews (id) where status = 'pending';

create table public.lucky_wheel_achievements (
  account_id uuid primary key references public.client_bot_users(id) on delete cascade,
  starting_count integer not null check (starting_count >= 0),
  earned_ids text[] not null,
  intro_seen_at timestamptz
);

create table public.lucky_wheel_achievement_rollout (
  id boolean primary key check (id),
  captured_at timestamptz not null default now()
);

alter table public.lucky_wheel_reviews enable row level security;
alter table public.lucky_wheel_achievements enable row level security;
alter table public.lucky_wheel_achievement_rollout enable row level security;
revoke all on public.lucky_wheel_reviews, public.lucky_wheel_achievements, public.lucky_wheel_achievement_rollout
  from public, anon, authenticated;
grant select, insert, update on public.lucky_wheel_reviews, public.lucky_wheel_achievements to service_role;
grant select, insert on public.lucky_wheel_achievement_rollout to service_role;

-- Keep the launch snapshot and the union of earned IDs. An edited result can
-- remove an achievement from the shelf without giving its spin to the player twice.
create function public.sync_lucky_wheel_achievements(p_starting jsonb, p_current jsonb)
returns void language plpgsql set search_path = ''
as $$
begin
  if now() < public.battle_pass_launch() then return; end if;

  perform pg_advisory_xact_lock(hashtext('lucky-wheel-achievements'), 0);
  if p_starting is not null then
    insert into public.lucky_wheel_achievement_rollout (id) values (true) on conflict do nothing;
    if found then
      insert into public.lucky_wheel_achievements (account_id, starting_count, earned_ids)
      select u.id, cardinality(p.earned_ids), p.earned_ids
      from jsonb_to_recordset(p_starting) as p(account_id uuid, earned_ids text[])
      join public.client_bot_users u on u.id = p.account_id
      on conflict do nothing;
    end if;
  end if;

  if not exists (select 1 from public.lucky_wheel_achievement_rollout) then return; end if;

  insert into public.lucky_wheel_achievements as existing (account_id, starting_count, earned_ids)
  select u.id, 0, p.earned_ids
  from jsonb_to_recordset(p_current) as p(account_id uuid, earned_ids text[])
  join public.client_bot_users u on u.id = p.account_id
  on conflict (account_id) do update
  set earned_ids = array(select distinct unnest(existing.earned_ids || excluded.earned_ids))
  where not (existing.earned_ids @> excluded.earned_ids);
end;
$$;

-- Past spins unlock in portions of three on the club's weekly boundary.
-- New achievements keep earning spins, including any remainder from launch.
create or replace function public.lucky_wheel_balance(p_account uuid)
returns integer language sql stable set search_path = ''
as $$
  select greatest(0,
    (select count(*) from public.battle_pass_rewards where account_id = p_account and milestone = 3)
    + (select count(*) from public.lucky_wheel_reviews where account_id = p_account and status = 'approved')
    + coalesce((
      select cardinality(earned_ids) / 3 - starting_count / 3
        + least(starting_count / 3, 3 * greatest(0, 1 + floor(extract(epoch from
          public.battle_pass_week(now()) - public.battle_pass_week(public.battle_pass_launch())
        ) / 604800)::integer))
      from public.lucky_wheel_achievements where account_id = p_account
    ), 0)
    - (select count(*) from public.lucky_wheel_draws where account_id = p_account and prize <> 'repeat')
  )::integer
$$;

create function public.lucky_wheel_intro(p_account uuid)
returns text language sql stable set search_path = ''
as $$
  select case
    when exists (
      select 1 from public.lucky_wheel_achievements
      where account_id = p_account and starting_count >= 12 and intro_seen_at is null
    ) then 'show'
    when now() >= public.battle_pass_launch()
      and not exists (select 1 from public.lucky_wheel_achievement_rollout) then 'pending'
    else 'hidden'
  end
$$;

revoke execute on function public.sync_lucky_wheel_achievements(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.sync_lucky_wheel_achievements(jsonb, jsonb) to service_role;
revoke execute on function public.lucky_wheel_intro(uuid) from public, anon, authenticated;
grant execute on function public.lucky_wheel_intro(uuid) to service_role;
