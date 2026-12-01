-- Award the bonus when the roster first records a chair, including edits from /admin/players.
-- The roster row serializes seating, and the timer lock orders the award against the start.
create or replace function public.award_early_seating_bonus()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  previous_players jsonb := '[]'::jsonb;
  candidates text[];
  timer public.timer_state%rowtype;
  bonus_chips bigint;
begin
  if tg_op = 'UPDATE' then
    if jsonb_typeof(old.data->'players') = 'array' then
      previous_players := old.data->'players';
    end if;
    if new.data->'players' is not distinct from old.data->'players' then
      return new;
    end if;
  elsif exists (
    select 1 from public.tournament_extras where tournament_id = new.tournament_id
  ) then
    -- For an upsert that updates an existing roster, award with the actual old row.
    return new;
  end if;

  if jsonb_typeof(new.data->'players') is distinct from 'array' then
    return new;
  end if;

  select array_agg(player->>'id') into candidates
  from jsonb_array_elements(new.data->'players') as player
  where player->>'status' = 'active'
    and (player->>'table') ~ '^[1-9][0-9]*$'
    and (player->>'seat') ~ '^[1-9][0-9]*$'
    and coalesce((player->>'earlySeatingBonusChips')::numeric, 0) = 0
    and not exists (
      select 1 from jsonb_array_elements(previous_players) as previous
      where previous->>'id' = player->>'id'
        and (
          coalesce((previous->>'earlySeatingBonusChips')::numeric, 0) > 0
          or ((previous->>'table') ~ '^[1-9][0-9]*$' and (previous->>'seat') ~ '^[1-9][0-9]*$')
        )
    );

  if candidates is null then
    return new;
  end if;

  select * into timer
  from public.timer_state
  where tournament_id = new.tournament_id
  for share;

  -- After the finish, the desk can seat the next game as soon as the previous roster
  -- is archived for settlement, even while the screen still shows the results.
  if not found or (
    timer.status <> 'not_started'
    and not (
      timer.status = 'finished'
      and coalesce(
        (new.data->'settling'->>'closesAt')::timestamptz - interval '1 hour' >= timer.finished_at,
        false
      )
    )
  ) then
    return new;
  end if;

  select 50::bigint * big_blind into bonus_chips
  from public.blind_levels
  where tournament_id = new.tournament_id and not is_break and big_blind > 0
  order by level_order
  limit 1;

  if bonus_chips is null then
    return new;
  end if;

  new.data := jsonb_set(new.data, '{players}', (
    select jsonb_agg(
      case when player->>'id' = any(candidates) then
        player || jsonb_build_object(
          'earlySeatingBonusChips', bonus_chips,
          'stack', (player->>'stack')::numeric + bonus_chips
        )
      else player end
      order by position
    )
    from jsonb_array_elements(new.data->'players') with ordinality as players(player, position)
  ));

  return new;
end;
$$;

create trigger tournament_extras_early_seating_bonus
before insert or update of data on public.tournament_extras
for each row execute function public.award_early_seating_bonus();
