-- Minimal local Supabase roles and Storage stubs. No scheduled jobs or HTTP extensions.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema cron;
create function cron.schedule(text,text,text) returns bigint language sql as $$ select 0::bigint $$;
create schema storage;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(bucket_id text);
create table cron.job(jobid bigint,jobname text);
create function cron.unschedule(bigint) returns bool language sql as $$ select true $$;
alter default privileges in schema public grant all on tables to authenticated, service_role;
alter default privileges in schema public grant usage,select on sequences to authenticated, service_role;
