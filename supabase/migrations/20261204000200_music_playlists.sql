begin;

create table if not exists public.music_playlists (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  created_at timestamptz not null default now()
);

create unique index if not exists music_playlists_name_idx on public.music_playlists (lower(name));

create table if not exists public.music_playlist_tracks (
  playlist_id uuid not null references public.music_playlists(id) on delete cascade,
  track_id uuid not null references public.music_audio_tracks(id) on delete cascade,
  position bigint generated always as identity,
  primary key (playlist_id, track_id)
);

create unique index if not exists music_playlist_tracks_position_idx
  on public.music_playlist_tracks (playlist_id, position);
create index if not exists music_playlist_tracks_track_idx on public.music_playlist_tracks (track_id);

alter table public.music_playlists enable row level security;
alter table public.music_playlist_tracks enable row level security;
revoke all on public.music_playlists, public.music_playlist_tracks from public, anon, authenticated;
grant select, insert on public.music_playlists to service_role;
grant select, insert, delete on public.music_playlist_tracks to service_role;

-- Only copy the original playlist when it is first created.
with initial_playlist as (
  insert into public.music_playlists (id, name)
  values ('00000000-0000-4000-8000-000000000001', 'Фоновый плейлист')
  on conflict (id) do nothing
  returning id
)
insert into public.music_playlist_tracks (playlist_id, track_id)
select playlist.id, track.id
from initial_playlist playlist
cross join public.music_audio_tracks track
where track.in_playlist
order by track.created_at, track.id;

alter table public.music_playback_state
  add column if not exists active_playlist_id uuid references public.music_playlists(id),
  add column if not exists current_playlist_id uuid references public.music_playlists(id),
  add column if not exists current_playlist_position bigint,
  add column if not exists last_playlist_position bigint,
  add column if not exists shuffle_enabled boolean not null default false,
  add column if not exists shuffle_played uuid[] not null default '{}';

update public.music_playback_state state
set active_playlist_id = '00000000-0000-4000-8000-000000000001',
    current_playlist_id = case when state.track_id is not null and state.request_id is null
      then '00000000-0000-4000-8000-000000000001'::uuid end,
    current_playlist_position = (
      select item.position from public.music_playlist_tracks item
      where item.playlist_id = '00000000-0000-4000-8000-000000000001' and item.track_id = state.track_id
    ),
    last_playlist_position = (
      select item.position from public.music_playlist_tracks item
      where item.playlist_id = '00000000-0000-4000-8000-000000000001' and item.track_id = state.last_playlist_track_id
    )
where state.active_playlist_id is null;

alter table public.music_playback_state alter column active_playlist_id set not null;

create or replace view public.music_catalog_tracks with (security_invoker = true) as
select track.id, track.title, track.artist, track.yandex_track_id, track.created_at
from public.music_audio_tracks track
where exists (select 1 from public.music_playlist_tracks item where item.track_id = track.id);

revoke all on public.music_catalog_tracks from public, anon, authenticated;
grant select on public.music_catalog_tracks to service_role;

create or replace function public.next_music_track(p_device uuid, p_finished uuid, p_skip boolean)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  player public.music_playback_state%rowtype;
  track public.music_audio_tracks%rowtype;
  next_request uuid;
  next_track uuid;
  next_position bigint;
begin
  select * into player from public.music_playback_state where singleton for update;
  if player.owner_id <> p_device and player.lease_until > now() then
    return jsonb_build_object('busy', true);
  end if;

  if player.token = p_finished or (
    player.request_id is null and player.current_playlist_id <> player.active_playlist_id
    and (player.owner_id is null or player.lease_until <= now())
  ) then
    if player.request_id is not null then
      update public.music_track_prizes
      set handled_as = case when p_skip then 'skipped' else 'queued' end
      where id = player.request_id and handled_as is null;
    elsif player.current_playlist_id = player.active_playlist_id then
      player.last_playlist_track_id := player.track_id;
      player.last_playlist_position := player.current_playlist_position;
      if player.shuffle_enabled then
        player.shuffle_played := array_append(player.shuffle_played, player.track_id);
      end if;
    end if;
    player.token := null;
    player.track_id := null;
    player.request_id := null;
    player.current_playlist_id := null;
    player.current_playlist_position := null;
  end if;

  if player.track_id is null then
    select id, audio_track_id into next_request, next_track
    from public.music_track_prizes
    where submitted_at is not null and handled_as is null and audio_track_id is not null
    order by submitted_at, id limit 1 for update;

    if next_track is null and player.shuffle_enabled then
      select item.track_id, item.position into next_track, next_position
      from public.music_playlist_tracks item
      where item.playlist_id = player.active_playlist_id
        and not (item.track_id = any(player.shuffle_played))
      order by (item.track_id is not distinct from player.last_playlist_track_id), random() limit 1;

      if next_track is null then
        player.shuffle_played := '{}';
        select item.track_id, item.position into next_track, next_position
        from public.music_playlist_tracks item
        where item.playlist_id = player.active_playlist_id
        order by (item.track_id is not distinct from player.last_playlist_track_id), random() limit 1;
      end if;
    elsif next_track is null then
      select item.track_id, item.position into next_track, next_position
      from public.music_playlist_tracks item
      where item.playlist_id = player.active_playlist_id
      order by (item.position <= coalesce(player.last_playlist_position, 0)), item.position limit 1;
    end if;

    if next_track is not null then
      player.track_id := next_track;
      player.request_id := next_request;
      player.token := gen_random_uuid();
      if next_request is null then
        player.current_playlist_id := player.active_playlist_id;
        player.current_playlist_position := next_position;
      end if;
    end if;
  end if;

  update public.music_playback_state
  set owner_id = case when player.track_id is not null then p_device end,
      lease_until = case when player.track_id is not null then now() + interval '2 minutes' end,
      token = player.token, track_id = player.track_id, request_id = player.request_id,
      current_playlist_id = player.current_playlist_id, current_playlist_position = player.current_playlist_position,
      last_playlist_track_id = player.last_playlist_track_id, last_playlist_position = player.last_playlist_position,
      shuffle_played = player.shuffle_played
  where singleton;

  if player.track_id is null then
    return jsonb_build_object('track', null);
  end if;

  select * into track from public.music_audio_tracks where id = player.track_id;
  return jsonb_build_object('track', jsonb_build_object(
    'id', track.id, 'title', track.title, 'artist', track.artist,
    'requestId', player.request_id, 'token', player.token
  ));
end;
$$;

revoke all on function public.next_music_track(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.next_music_track(uuid, uuid, boolean) to service_role;
notify pgrst, 'reload schema';

commit;
