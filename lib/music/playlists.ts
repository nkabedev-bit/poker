import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { MusicTrack } from "@/lib/music/audio";
import { readAllPages } from "@/lib/supabase/read-all-pages";

export async function readMusicPlaybackSettings(supabase: SupabaseClient) {
  const { data, error } = await supabase.from("music_playback_state")
    .select("active_playlist_id, shuffle_enabled").eq("singleton", true).single();
  if (error) throw error;
  return data as { active_playlist_id: string; shuffle_enabled: boolean };
}

export async function resolveMusicPlaylistId(supabase: SupabaseClient, playlistId?: string) {
  if (!playlistId) return (await readMusicPlaybackSettings(supabase)).active_playlist_id;
  const { data, error } = await supabase.from("music_playlists").select("id").eq("id", playlistId).maybeSingle();
  if (error) throw error;
  return data ? playlistId : null;
}

export async function readMusicPlaylist(supabase: SupabaseClient, playlistId: string) {
  const items = await readAllPages<{ track: MusicTrack }>((from, to) => supabase.from("music_playlist_tracks")
    .select("track:music_audio_tracks(id, title, artist, yandex_track_id)")
    .eq("playlist_id", playlistId).order("position").range(from, to));
  return items.map(({ track }) => track);
}

export async function addMusicPlaylistTrack(supabase: SupabaseClient, playlistId: string, trackId: string) {
  const { data, error } = await supabase.from("music_playlist_tracks")
    .upsert({ playlist_id: playlistId, track_id: trackId }, {
      onConflict: "playlist_id,track_id",
      ignoreDuplicates: true,
    }).select("track_id").maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
