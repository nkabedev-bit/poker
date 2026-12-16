begin;
insert into public.staff_availability_exclusions (telegram_id) values (104);
insert into public.tma_admins (telegram_id, name, role) values
  (511564749, 'A', 'floor'), (384428007, 'B', 'floor'), (104, 'C', 'dealer'),
  (101, 'A', 'dealer'), (102, 'B', 'floor');
delete from public.tma_admins where telegram_id = 104;
insert into public.tma_admins (telegram_id, name, role) values (104, 'Renamed', 'floor');

set local role service_role;
do $$
declare
  monday date := '2099-12-07';
begin
  if exists (select from public.staff_availability_roster where telegram_id in (511564749, 384428007, 104))
    or public.claim_staff_availability_poll(monday, 104) then
    raise exception 'excluded account entered roster';
  end if;
  if (select count(*) from public.staff_availability_roster where telegram_id in (101, 102)) <> 2 then
    raise exception 'employee excluded by name or role';
  end if;

  insert into public.staff_availability_polls (week_of, telegram_id, selected_days, poll_id)
    values (monday, 101, '{1,3}', null), (monday, 102, null, 'existing-poll');

  if not public.claim_staff_availability_poll(monday, 101) then
    raise exception 'early app answer prevented delivery';
  end if;
  if public.claim_staff_availability_poll(monday, 101) or public.claim_staff_availability_poll(monday, 102) then
    raise exception 'duplicate claim for an in-flight or previously sent poll';
  end if;

  update public.staff_availability_polls set poll_claimed_at = null where week_of = monday and telegram_id = 101;
  if not public.claim_staff_availability_poll(monday, 101) then
    raise exception 'cannot retry a rejected poll';
  end if;
  if not exists (select from public.staff_availability_polls where week_of = monday and telegram_id = 101
    and selected_days = '{1,3}' and poll_claimed_at is not null) then
    raise exception 'lost app answer';
  end if;
  insert into public.tma_admins (telegram_id, name, role) values (103, 'New', 'dealer');
  if not public.claim_staff_availability_poll(monday, 103)
    or not public.claim_staff_availability_poll(monday + 7, 101) then
    raise exception 'new staff or next week skipped';
  end if;
end;
$$;
rollback;
