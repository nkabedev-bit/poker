import { NextResponse } from "next/server";
import { z } from "zod";
import { hasMusicAdminSession } from "@/lib/music/admin-session";
import { readMusicPlaylist } from "@/lib/music/audio";
import { parseYandexTrackUrl } from "@/lib/music/yandex-tracks";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const commandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("next"), deviceId: z.uuid(), finished: z.uuid().nullable(), skip: z.boolean() }),
  z.object({ action: z.literal("ping"), deviceId: z.uuid() }),
  z.object({ action: z.literal("stop"), deviceId: z.uuid() }),
  z.object({ action: z.literal("skip"), id: z.uuid() }),
  z.object({ action: z.literal("remove"), id: z.uuid() }),
]);

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function GET() {
  if (!await hasMusicAdminSession()) return errorResponse("Войдите в админку.", 401);

  try {
    const supabase = createSupabaseAdminClient();
    const [playlist, requests] = await Promise.all([
      readMusicPlaylist(supabase),
      supabase.from("music_track_prizes")
        .select("id, track_url, track_title, track_artist, audio_track_id, client_bot_users(display_name)")
        .not("submitted_at", "is", null)
        .is("handled_as", null)
        .order("submitted_at").order("id").limit(100),
    ]);
    if (requests.error) throw requests.error;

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
    return NextResponse.json({ playlist, queue }, { headers: { "Cache-Control": "private, no-store" } });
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
        const { error } = await supabase.from("music_audio_tracks").update({ in_playlist: false })
          .eq("id", input.id);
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
