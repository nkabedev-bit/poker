import { NextResponse } from "next/server";
import { z } from "zod";
import { hasMusicAdminSession } from "@/lib/music/admin-session";
import { readMusicPlaybackSettings, readMusicPlaylist, resolveMusicPlaylistId } from "@/lib/music/playlists";
import { parseYandexTrackUrl } from "@/lib/music/yandex-tracks";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { readAllPages } from "@/lib/supabase/read-all-pages";

const commandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("next"), deviceId: z.uuid(), finished: z.uuid().nullable(), skip: z.boolean() }),
  z.object({ action: z.literal("ping"), deviceId: z.uuid() }),
  z.object({ action: z.literal("stop"), deviceId: z.uuid() }),
  z.object({ action: z.literal("skip"), id: z.uuid() }),
  z.object({ action: z.literal("remove"), id: z.guid(), playlistId: z.uuid().optional() }),
  z.object({ action: z.literal("createPlaylist"), name: z.string().trim().min(1).max(100) }),
  z.object({ action: z.literal("activatePlaylist"), playlistId: z.uuid() }),
  z.object({ action: z.literal("shuffle"), enabled: z.boolean() }),
]);

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function GET(request: Request) {
  if (!await hasMusicAdminSession()) return errorResponse("Войдите в админку.", 401);

  try {
    const supabase = createSupabaseAdminClient();
    const [settings, playlists, requests] = await Promise.all([
      readMusicPlaybackSettings(supabase),
      readAllPages<{ id: string; name: string }>((from, to) => supabase.from("music_playlists")
        .select("id, name").order("created_at").order("id").range(from, to)),
      supabase.from("music_track_prizes")
        .select("id, track_url, track_title, track_artist, audio_track_id, client_bot_users(display_name)")
        .not("submitted_at", "is", null)
        .is("handled_as", null)
        .order("submitted_at").order("id").limit(100),
    ]);
    if (requests.error) throw requests.error;
    const requestedPlaylist = new URL(request.url).searchParams.get("playlistId");
    const playlistId = playlists.find(({ id }) => id === requestedPlaylist)?.id ?? settings.active_playlist_id;
    const playlist = await readMusicPlaylist(supabase, playlistId);

    const queue = requests.data.map((row) => {
      const account = Array.isArray(row.client_bot_users) ? row.client_bot_users[0] : row.client_bot_users;
      return {
        id: row.id,
        playable: Boolean(row.audio_track_id),
        url: row.track_url ? parseYandexTrackUrl(row.track_url)?.url ?? null : null,
        title: row.track_title,
        artist: row.track_artist,
        nickname: account?.display_name ?? null,
      };
    });
    return NextResponse.json({
      playlist, playlistId, playlists, queue,
      activePlaylistId: settings.active_playlist_id,
      shuffleEnabled: settings.shuffle_enabled,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Could not load music queue", error);
    return errorResponse("Не удалось загрузить музыку.", 503);
  }
}

export async function POST(request: Request) {
  if (!await hasMusicAdminSession()) return errorResponse("Войдите в админку.", 401);
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return errorResponse("Неверный формат запроса.", 415);
  }
  const command = commandSchema.safeParse(await request.json().catch(() => null));
  if (!command.success) return errorResponse("Проверьте данные заявки.", 400);
  const input = command.data;

  try {
    const supabase = createSupabaseAdminClient();

    switch (input.action) {
      case "next": {
        const { data, error } = await supabase.rpc("next_music_track", {
          p_device: input.deviceId, p_finished: input.finished, p_skip: input.skip,
        });
        if (error) throw error;
        if (data.busy) return errorResponse("Музыка уже играет на другом устройстве. Остановите её там.", 409);
        return NextResponse.json(data);
      }
      case "ping":
      case "stop": {
        const update = input.action === "ping"
          ? { lease_until: new Date(Date.now() + 120_000).toISOString() }
          : { owner_id: null, lease_until: null };
        const { data, error } = await supabase.from("music_playback_state")
          .update(update).eq("owner_id", input.deviceId).select("singleton").maybeSingle();
        if (error) throw error;
        if (!data && input.action === "ping") return errorResponse("Воспроизведение передано другому устройству.", 409);
        break;
      }
      case "skip": {
        const { error } = await supabase.from("music_track_prizes").update({ handled_as: "skipped" })
          .eq("id", input.id).is("handled_as", null).not("submitted_at", "is", null);
        if (error) throw error;
        break;
      }
      case "remove": {
        const playlistId = await resolveMusicPlaylistId(supabase, input.playlistId);
        if (!playlistId) return errorResponse("Плейлист не найден.", 404);
        const { error } = await supabase.from("music_playlist_tracks").delete()
          .eq("playlist_id", playlistId).eq("track_id", input.id);
        if (error) throw error;
        break;
      }
      case "createPlaylist": {
        const { data, error } = await supabase.from("music_playlists").insert({ name: input.name }).select("id").single();
        if (error?.code === "23505") return errorResponse("Плейлист с таким названием уже есть.", 409);
        if (error) throw error;
        return NextResponse.json({ id: data.id }, { status: 201 });
      }
      case "activatePlaylist": {
        const playlistId = await resolveMusicPlaylistId(supabase, input.playlistId);
        if (!playlistId) return errorResponse("Плейлист не найден.", 404);
        const { error } = await supabase.from("music_playback_state").update({
          active_playlist_id: playlistId,
          last_playlist_track_id: null,
          last_playlist_position: null,
          shuffle_played: [],
        }).eq("singleton", true).neq("active_playlist_id", playlistId);
        if (error) throw error;
        break;
      }
      case "shuffle": {
        const { error } = await supabase.from("music_playback_state").update({
          shuffle_enabled: input.enabled,
          shuffle_played: [],
        }).eq("singleton", true).neq("shuffle_enabled", input.enabled);
        if (error) throw error;
        break;
      }
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Could not control music", error);
    return errorResponse("Не удалось обновить плеер. Попробуйте ещё раз.", 503);
  }
}
