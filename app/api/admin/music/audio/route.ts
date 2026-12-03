import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { hasMusicAdminSession } from "@/lib/music/admin-session";
import { maxMusicBytes, MusicFileError, saveMusicAudio } from "@/lib/music/audio";
import { parseYandexTrackUrl } from "@/lib/music/yandex-tracks";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request) {
  if (!await hasMusicAdminSession()) {
    return NextResponse.json({ error: "Войдите в админку." }, { status: 401 });
  }
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ error: "Загрузите файл из админки." }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data;")) {
    return NextResponse.json({ error: "Выберите аудиофайл." }, { status: 415 });
  }
  if (Number(request.headers.get("content-length")) > maxMusicBytes + 65_536) {
    return NextResponse.json({ error: "Файл должен быть до 20 МБ." }, { status: 413 });
  }

  try {
    const form = await request.formData();
    const file = form.get("file");
    const link = String(form.get("yandexUrl") ?? "").trim();
    const track = link ? parseYandexTrackUrl(link) : null;
    if (link && !track) throw new MusicFileError("Вставьте ссылку на трек из Яндекс Музыки.");
    if (!(file instanceof File) || file.size > maxMusicBytes) {
      throw new MusicFileError("Выберите аудиофайл до 20 МБ.");
    }

    await saveMusicAudio(createSupabaseAdminClient(), {
      id: randomUUID(),
      bytes: Buffer.from(await file.arrayBuffer()),
      name: file.name,
      title: String(form.get("title") ?? ""),
      inPlaylist: true,
      yandexTrackId: track?.trackId,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof MusicFileError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("Could not save music file", error);
    return NextResponse.json({ error: "Не удалось загрузить аудиофайл." }, { status: 503 });
  }
}
