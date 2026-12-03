insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('club-music', 'club-music', false, 20000000, array['audio/mpeg', 'audio/mp4']);

create table public.music_audio_tracks (
  id uuid primary key default gen_random_uuid(),
  object_path text not null unique,
  title text not null,
  artist text,
  yandex_track_id text,
  in_playlist boolean not null default false,
  created_at timestamptz not null default now()
);

create index music_audio_tracks_playlist_idx
  on public.music_audio_tracks (created_at, id) where in_playlist;

alter table public.music_audio_tracks enable row level security;
revoke all on table public.music_audio_tracks from public, anon, authenticated;
grant select, insert, update, delete on table public.music_audio_tracks to service_role;

alter table public.music_track_prizes
  add column audio_track_id uuid references public.music_audio_tracks(id),
  drop constraint music_track_prizes_check1,
  add constraint music_track_prizes_audio_check check (
    (track_url is null and audio_track_id is null) = (submitted_at is null)
  );

create table public.music_playback_state (
  singleton boolean primary key default true check (singleton),
  owner_id uuid,
  lease_until timestamptz,
  token uuid,
  track_id uuid references public.music_audio_tracks(id),
  request_id uuid references public.music_track_prizes(id) on delete set null,
  last_playlist_track_id uuid references public.music_audio_tracks(id)
);

insert into public.music_playback_state default values;
alter table public.music_playback_state enable row level security;
revoke all on table public.music_playback_state from public, anon, authenticated;
grant select, update on table public.music_playback_state to service_role;

create function public.next_music_track(p_device uuid, p_finished uuid, p_skip boolean)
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
begin
  select * into player from public.music_playback_state where singleton for update;
  if player.owner_id <> p_device and player.lease_until > now() then
    return jsonb_build_object('busy', true);
  end if;

  if player.token = p_finished then
    if player.request_id is not null then
      update public.music_track_prizes
      set handled_as = case when p_skip then 'skipped' else 'queued' end
      where id = player.request_id and handled_as is null;
    else
      player.last_playlist_track_id := player.track_id;
    end if;
    player.token := null;
    player.track_id := null;
    player.request_id := null;
  end if;

  if player.track_id is null then
    select id, audio_track_id into next_request, next_track
    from public.music_track_prizes
    where submitted_at is not null and handled_as is null and audio_track_id is not null
    order by submitted_at, id limit 1 for update;

    if next_track is null then
      select t.id into next_track
      from public.music_audio_tracks t
      left join public.music_audio_tracks last on last.id = player.last_playlist_track_id
      where t.in_playlist and (last.id is null or (t.created_at, t.id) > (last.created_at, last.id))
      order by t.created_at, t.id limit 1;
    end if;

    if next_track is null then
      select id into next_track from public.music_audio_tracks where in_playlist order by created_at, id limit 1;
    end if;

    if next_track is not null then
      player.track_id := next_track;
      player.request_id := next_request;
      player.token := gen_random_uuid();
    end if;
  end if;

  update public.music_playback_state
  set owner_id = case when player.track_id is not null then p_device end,
      lease_until = case when player.track_id is not null then now() + interval '2 minutes' end,
      token = player.token, track_id = player.track_id, request_id = player.request_id,
      last_playlist_track_id = player.last_playlist_track_id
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
