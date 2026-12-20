alter table public.guest_passes drop constraint if exists guest_passes_source_check;
alter table public.guest_passes add constraint guest_passes_source_check
  check (source in ('raffle','win','mystery'));

-- Run with the desk's service role, never elevate an ordinary bounty_log writer.
-- A physical prize keeps its UUID when the desk rewrites a knockout as a re-entry.
create or replace function public.save_guest_mystery_passes(entry public.bounty_log)
returns void language plpgsql set search_path = '' as $$
declare
  award jsonb;
  seat jsonb;
  prize_id text;
  amount integer;
begin
  if entry.cancelled then return; end if;
  for award in select value from jsonb_array_elements(entry.killers) loop
    if award #>> '{screenCard,kind}' = 'pass' and award #>> '{screenCard,passAccountId}' is null then
      prize_id := entry.id::text || ':' || (award->>'id');
      amount := (award #>> '{screenCard,amount}')::int;
    elsif award->>'guestPassId' is not null then
      prize_id := award->>'guestPassId';
      amount := (award->>'guestPassCount')::int;
    else
      continue;
    end if;
    select p into seat from jsonb_array_elements(entry.players_before) p
      where p->>'id' = award->>'id';
    if not found or seat->>'accountId' is not null or seat->>'telegramId' is not null then
      continue;
    end if;
    insert into public.guest_passes(source, source_id, player_name, won_at)
      select 'mystery', prize_id || ':' || n, seat->>'name', entry.recorded_at
      from generate_series(1, amount) n
      on conflict do nothing;
  end loop;
end $$;
revoke all on function public.save_guest_mystery_passes(public.bounty_log) from public, anon, authenticated;
grant execute on function public.save_guest_mystery_passes(public.bounty_log) to service_role;

create or replace function public.revoke_guest_mystery_passes(prize_id text)
returns void language plpgsql set search_path = '' as $$
declare
  recipient uuid;
begin
  for recipient in delete from public.guest_passes
    where source = 'mystery' and starts_with(source_id, prize_id || ':')
    returning credited_to
  loop
    if recipient is not null then
      update public.client_bot_users set free_entries = free_entries - 1
        where id = recipient and free_entries > 0;
      if not found then
        raise exception 'Проходка уже использована. Сначала верните её на баланс игрока.' using errcode='PT409';
      end if;
    end if;
  end loop;
end $$;
revoke all on function public.revoke_guest_mystery_passes(text) from public, anon, authenticated;
grant execute on function public.revoke_guest_mystery_passes(text) to service_role;
grant delete on public.guest_passes to service_role;

create or replace function public.track_guest_mystery_passes()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon','authenticated') then return null; end if;
  if tg_op = 'INSERT' then
    perform public.save_guest_mystery_passes(new);
  else
    -- Screen undo deletes the record. A re-entry only updates it.
    perform public.revoke_guest_mystery_passes(old.id::text);
  end if;
  return null;
end $$;
create or replace trigger guest_mystery_win after insert on public.bounty_log
  for each row when (jsonb_typeof(new.killers) = 'array')
  execute function public.track_guest_mystery_passes();
create or replace trigger guest_mystery_undo after delete on public.bounty_log
  for each row when (old.killers #>> '{0,screenCard,session}' is not null)
  execute function public.track_guest_mystery_passes();

-- Verified unpaid guest draw on December 19. Do not replay old handouts.
select public.save_guest_mystery_passes(b) from public.bounty_log b
where b.id = 'cc2551db-4b11-4f36-99d1-695507124ebb' and not b.cancelled;
notify pgrst, 'reload schema';
