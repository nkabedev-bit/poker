import { NextResponse } from "next/server";
import { z } from "zod";
import { hasMusicAdminSession } from "@/lib/music/admin-session";
import { saveMusicAudio, yandexMusicAssetId } from "@/lib/music/audio";
import { addMusicPlaylistTrack, resolveMusicPlaylistId } from "@/lib/music/playlists";
import { downloadYandexTrack, hasYandexMusicToken, readYandexPlaylist } from "@/lib/music/yandex-catalog";
import { parseYandexPlaylistUrl, yandexPlaylistBatchSize } from "@/lib/music/yandex-tracks";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

const commandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read"), url: z.string().trim().min(1).max(2048) }),
  z.object({
    action: z.literal("add"),
    trackIds: z.array(z.string().regex(/^\d{1,20}$/)).min(1).max(yandexPlaylistBatchSize),
    playlistId: z.uuid().optional(),
  }),
]);

type Download = Awaited<ReturnType<typeof downloadYandexTrack>>;
type PreparedTrack =
  | { state: "ready"; id: string; download: Download }
  | { state: "existing" | "unavailable" | "failed" };

function failure(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

async function addTracks(trackIds: string[], selectedId?: string) {
  const supabase = createSupabaseAdminClient();
  const playlistId = await resolveMusicPlaylistId(supabase, selectedId);
  if (!playlistId) return null;
  const ids = [...new Set(trackIds)];
  const { data: saved, error } = await supabase.from("music_audio_tracks")
    .select("id, yandex_track_id").in("yandex_track_id", ids);
  if (error) throw error;

  const savedIds = new Set(saved.map((row) => row.id));
  const existingTracks = new Set<string>();
  if (savedIds.size) {
    const { data: members, error } = await supabase.from("music_playlist_tracks")
      .select("track_id").eq("playlist_id", playlistId).in("track_id", [...savedIds]);
    if (error) throw error;
    const memberIds = new Set(members.map(({ track_id }) => track_id));
    for (const row of saved) {
      if (memberIds.has(row.id)) existingTracks.add(row.yandex_track_id);
    }
  }
  const prepared = await Promise.all(ids.map(async (trackId): Promise<PreparedTrack> => {
    if (existingTracks.has(trackId)) return { state: "existing" };
    const id = yandexMusicAssetId(trackId);
    if (savedIds.has(id)) return { state: "ready", id, download: null };
    try {
      const download = await downloadYandexTrack(trackId);
      return download ? { state: "ready", id, download } : { state: "unavailable" };
    } catch (error) {
      console.error("Could not download playlist track", trackId, error);
      return { state: "failed" };
    }
  }));

  const result = { added: 0, existing: 0, unavailable: 0, failed: 0 };
  for (const track of prepared) {
    if (track.state !== "ready") {
      result[track.state]++;
      continue;
    }

    try {
      if (track.download) {
        const { bytes, track: metadata } = track.download;
        await saveMusicAudio(supabase, {
          id: track.id,
          bytes,
          name: `${metadata.id}.mp3`,
          title: metadata.title,
          artist: metadata.artist ?? undefined,
          inPlaylist: false,
          yandexTrackId: metadata.id,
        });
      }

      // Downloads run in parallel, and the tracks enter the player in playlist order.
      const added = await addMusicPlaylistTrack(supabase, playlistId, track.id);
      result[added ? "added" : "existing"]++;
    } catch (error) {
      console.error("Could not add Yandex Music playlist track", track.id, error);
      result.failed++;
    }
  }
  return result;
}

export async function POST(request: Request) {
  if (!await hasMusicAdminSession()) return failure("Войдите в админку.", 401);
  if (request.headers.get("sec-fetch-site") === "cross-site") return failure("Откройте импорт в админке.", 403);
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return failure("Неверный формат запроса.", 415);
  }
  const parsed = commandSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure("Проверьте ссылку на плейлист.", 400);
  if (!hasYandexMusicToken()) return failure("Подключите аккаунт Яндекс Музыки на сервере.", 503);

  try {
    if (parsed.data.action === "add") {
      const result = await addTracks(parsed.data.trackIds, parsed.data.playlistId);
      return result ? NextResponse.json(result) : failure("Плейлист не найден.", 404);
    }
    const reference = parseYandexPlaylistUrl(parsed.data.url);
    if (!reference) return failure("Вставьте ссылку на плейлист из Яндекс Музыки.", 400);
    const playlist = await readYandexPlaylist(reference);
    if (!playlist) return failure("Яндекс не открыл этот плейлист. Проверьте ссылку и доступ к нему.", 404);
    return NextResponse.json(playlist);
  } catch (error) {
    console.error("Yandex Music playlist import failed", error);
    return failure("Не удалось импортировать плейлист. Попробуйте ещё раз по той же ссылке.", 503);
  }
}
