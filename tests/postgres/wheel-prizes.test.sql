begin;
set local role service_role;
do $$
declare
  noon timestamptz := '2099-12-10 12:00:00+03';
  report record;
begin
  insert into public.lucky_wheel_draws (request_id, prize, created_at, issued_at) values
    (gen_random_uuid(), 'deck', noon - interval '24 hours', null),
    (gen_random_uuid(), 'shirt', noon - interval '13 hours', noon - interval '12 hours'),
    (gen_random_uuid(), 'track', noon - interval '1 minute', null),
    (gen_random_uuid(), 'socks', noon, null);

  if exists (select from public.claim_lucky_wheel_admin_digest(noon - interval '1 second')) then
    raise exception 'early report';
  end if;
  select * into strict report from public.claim_lucky_wheel_admin_digest(noon);
  if report.period_end <> noon or report.period_start <> noon - interval '24 hours'
    or jsonb_array_length(report.prizes) <> 2
    or report.prizes->0->>'prize' <> 'deck' or report.prizes->1->>'prize' <> 'shirt' then
    raise exception 'wrong noon report';
  end if;
  if exists (select from public.claim_lucky_wheel_admin_digest(noon + interval '1 minute')) then
    raise exception 'parallel delivery';
  end if;
  select * into strict report from public.claim_lucky_wheel_admin_digest(noon + interval '5 minutes');
  if report.attempts <> 2 then raise exception 'missing retry'; end if;
  update public.lucky_wheel_admin_digests set sent_at = noon + interval '5 minutes' where period_end = noon;
  if exists (select from public.claim_lucky_wheel_admin_digest(noon + interval '1 hour')) then
    raise exception 'duplicate delivery';
  end if;
  select * into strict report from public.claim_lucky_wheel_admin_digest(noon + interval '24 hours');
  if jsonb_array_length(report.prizes) <> 1 or report.prizes->0->>'prize' <> 'socks' then
    raise exception 'wrong noon boundary';
  end if;
end;
$$;
rollback;
