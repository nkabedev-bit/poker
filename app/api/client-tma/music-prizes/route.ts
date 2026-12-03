import { NextResponse } from "next/server";
import { z } from "zod";
import { requireClientTmaAuth } from "@/lib/client-tma/require-auth";
import { hasUnlimitedMusicAccess } from "@/lib/music/test-access";
import { resolveYandexTrack, searchYandexTracks } from "@/lib/music/yandex-catalog";

const trackUrl = z.string().trim().min(1).max(2048);
const commandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("search"), query: z.string().trim().min(2).max(150) }),
  z.object({ action: z.literal("resolve"), url: trackUrl }),
  z.object({ action: z.literal("submit"), url: trackUrl, prizeId: z.uuid().nullable(), submissionId: z.uuid() }),
]);

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

async function authorize(request: Request) {
  const initData = request.headers.get("X-Telegram-Init-Data");
  if (initData && !process.env.CLIENT_TELEGRAM_BOT_TOKEN) {
    return { error: errorResponse("Вход через Telegram временно недоступен.", 503) };
  }

  const auth = await requireClientTmaAuth(request);
  if (auth.error) return { error: auth.error };

  const unlimited = hasUnlimitedMusicAccess(request, auth.user.telegram_id);
  return { auth, unlimited };
}

async function nextPrizeId(auth: NonNullable<Awaited<ReturnType<typeof authorize>>["auth"]>) {
  const { data, error } = await auth.supabase.from("music_track_prizes")
    .select("id")
    .eq("account_id", auth.userId)
    .is("submitted_at", null)
    .order("created_at")
    .order("id")
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data?.id as string | undefined) ?? null;
}

export async function GET(request: Request) {
  const access = await authorize(request);
  if (access.error) return access.error;

  try {
    return NextResponse.json({
      unlimited: access.unlimited,
      prizeId: access.unlimited ? null : await nextPrizeId(access.auth),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Could not load music prizes", error);
    return errorResponse("Не удалось загрузить музыкальные призы.", 503);
  }
}

export async function POST(request: Request) {
  const access = await authorize(request);
  if (access.error) return access.error;
  const { auth, unlimited } = access;

  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return errorResponse("Неверный формат запроса.", 415);
  }
  const command = commandSchema.safeParse(await request.json().catch(() => null));
  if (!command.success) return errorResponse("Проверьте название трека или ссылку.", 400);
  const input = command.data;

  try {
    if (input.action === "submit") {
      const { data: existing, error: existingError } = await auth.supabase.from("music_track_prizes")
        .select("id")
        .eq("account_id", auth.userId)
        .eq("submission_id", input.submissionId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existing) return NextResponse.json({ ok: true });
    }

    const prizeId = unlimited ? null : await nextPrizeId(auth);
    if (!unlimited && !prizeId) return errorResponse("У вас нет доступного приза «Выбрать трек».", 403);

    if (input.action === "search") {
      return NextResponse.json({ tracks: await searchYandexTracks(input.query) });
    }
    if (input.action === "submit" && !unlimited && input.prizeId !== prizeId) {
      return errorResponse("Этот приз уже использован. Обновите список призов.", 409);
    }

    const track = await resolveYandexTrack(input.url);
    if (!track) return errorResponse("Откройте доступный трек в Яндекс Музыке и скопируйте его ссылку.", 400);
    if (input.action === "resolve") return NextResponse.json({ track });

    const row = {
      submission_id: input.submissionId,
      submitted_at: new Date().toISOString(),
      track_url: track.url,
      track_title: track.title,
      track_artist: track.artist,
    };
    const table = auth.supabase.from("music_track_prizes");
    const write = unlimited
      ? table.insert({ ...row, account_id: auth.userId })
      : table.update(row).eq("id", prizeId).eq("account_id", auth.userId).is("submitted_at", null);
    const { data, error } = await write.select("id").maybeSingle();
    if (error && error.code !== "23505") throw error;
    if (data) return NextResponse.json({ ok: true });

    const retry = await auth.supabase.from("music_track_prizes")
      .select("id").eq("account_id", auth.userId).eq("submission_id", input.submissionId).maybeSingle();
    if (retry.error) throw retry.error;
    if (retry.data) return NextResponse.json({ ok: true });
    return errorResponse("Этот приз уже использован. Обновите список призов.", 409);
  } catch (error) {
    console.error("Music prize request failed", error);
    return errorResponse(input.action === "search"
      ? "Поиск Яндекс Музыки временно недоступен. Можно вставить ссылку на трек."
      : "Не удалось обработать заявку. Попробуйте ещё раз.", 503);
  }
}
