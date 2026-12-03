import { NextResponse } from "next/server";
import { z } from "zod";
import { findClientBotUserByNickname } from "@/lib/client-bot/nickname-match";
import { hasPublicEnv } from "@/lib/env";
import { parseYandexTrackUrl } from "@/lib/music/yandex-tracks";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const commandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("grant"), nickname: z.string().trim().min(1).max(100), id: z.uuid() }),
  z.object({ action: z.literal("handle"), id: z.uuid(), outcome: z.enum(["queued", "skipped"]) }),
]);

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

async function hasAdminSession() {
  if (!hasPublicEnv()) return false;
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  return !error && Boolean(user && (
    user.app_metadata.role === "admin" ||
    (user.email_confirmed_at && adminEmail && user.email?.toLowerCase() === adminEmail)
  ));
}

export async function GET() {
  if (!await hasAdminSession()) return errorResponse("Очередь доступна после входа в админку.", 401);

  try {
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase.from("music_track_prizes")
      .select("id, track_url, track_title, track_artist, client_bot_users(display_name)")
      .not("submitted_at", "is", null)
      .is("handled_as", null)
      .order("submitted_at")
      .order("id")
      .limit(100);
    if (error) throw error;

    const queue = data.flatMap((row) => {
      const track = parseYandexTrackUrl(row.track_url);
      if (!track) return [];
      const account = Array.isArray(row.client_bot_users) ? row.client_bot_users[0] : row.client_bot_users;
      return [{ id: row.id, url: track.url, title: row.track_title, artist: row.track_artist, nickname: account?.display_name ?? null }];
    });
    return NextResponse.json({ queue }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Could not load music queue", error);
    return errorResponse("Не удалось загрузить очередь.", 503);
  }
}

export async function POST(request: Request) {
  if (!await hasAdminSession()) return errorResponse("Войдите в админку.", 401);
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return errorResponse("Неверный формат запроса.", 415);
  }
  const command = commandSchema.safeParse(await request.json().catch(() => null));
  if (!command.success) return errorResponse("Проверьте данные заявки.", 400);
  const input = command.data;

  try {
    const supabase = createSupabaseAdminClient();
    if (input.action === "grant") {
      const { ambiguous, user } = await findClientBotUserByNickname(supabase, input.nickname);
      if (ambiguous) return errorResponse("Найдено несколько игроков с таким ником.", 409);
      if (!user) return errorResponse("У игрока с таким ником нет профиля клуба.", 404);

      const { error } = await supabase.from("music_track_prizes")
        .upsert({ id: input.id, account_id: user.id }, { onConflict: "id", ignoreDuplicates: true });
      if (error) throw error;
      return NextResponse.json({ nickname: user.displayName });
    }

    const { error } = await supabase.from("music_track_prizes")
      .update({ handled_as: input.outcome })
      .eq("id", input.id)
      .not("submitted_at", "is", null)
      .is("handled_as", null);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Could not update music queue", error);
    return errorResponse("Не удалось сохранить изменение.", 503);
  }
}
