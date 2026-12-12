-- Minimal local Supabase roles and Storage stubs. No scheduled jobs or HTTP extensions.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema cron;
create function cron.schedule(text,text,text) returns bigint language sql as $$ select 0::bigint $$;
create schema storage;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(bucket_id text);
\ir ../../supabase/migrations/202604280001_poker_mvp.sql
\ir ../../supabase/migrations/202605010001_tournament_extras.sql
\ir ../../supabase/migrations/202605040001_tma.sql
\ir ../../supabase/migrations/202605130001_client_bot_users.sql
\ir ../../supabase/migrations/202605130002_reentry_cutoff.sql
\ir ../../supabase/migrations/202606050001_double_reentry.sql
\ir ../../supabase/migrations/202609010002_tournament_events.sql
\ir ../../supabase/migrations/202609010006_tournament_results.sql
\ir ../../supabase/migrations/202609030002_vip_tickets.sql
\ir ../../supabase/migrations/202609050001_duo_tickets.sql
\ir ../../supabase/migrations/202609050004_yandex_accounts.sql
\ir ../../supabase/migrations/202609050005_signups_by_account.sql
\ir ../../supabase/migrations/202609060002_event_waitlist.sql
\ir ../../supabase/migrations/202609060003_reserved_tickets.sql
\ir ../../supabase/migrations/202609070002_signup_no_show.sql
-- The queue migration also schedules HTTP calls. These are its two signup columns.
alter table public.event_signups add column waitlist_offer_expires_at timestamptz, add column waitlist_offered_at timestamptz;
\ir ../../supabase/migrations/202612020001_event_late_entry_stage.sql
\ir ../../supabase/migrations/20261202010400_evening_capacity_99.sql
\ir ../../supabase/migrations/20261205000100_shotout.sql
\ir ../../supabase/migrations/20261207000300_event_invite_only.sql
\ir ../../supabase/migrations/20261207000400_tournament_finances.sql
\ir ../../supabase/migrations/20261211000100_event_free_reentry.sql
grant all on all tables in schema public to authenticated, service_role;
