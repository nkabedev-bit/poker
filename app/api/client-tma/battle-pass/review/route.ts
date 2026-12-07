import { after, NextResponse } from "next/server";
import { readReviewPhoto } from "@/lib/battle-pass/review-photo";
import { getClientBot } from "@/lib/client-bot/broadcast";
import { sendReviewToModerator } from "@/lib/client-bot/review-command";
import { requireClientTmaAuth } from "@/lib/client-tma/require-auth";

export async function GET(request: Request) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  const { data, error } = await auth.supabase.from("lucky_wheel_reviews").select("status")
    .eq("account_id", auth.userId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) {
    console.error("Could not load the player's review request", error);
    return NextResponse.json({ error: "Не удалось загрузить заявку." }, { status: 503 });
  }
  return NextResponse.json({ status: data?.status ?? null });
}

export async function POST(request: Request) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  if (!process.env.CLIENT_TELEGRAM_WEBHOOK_SECRET || !process.env.CLIENT_TELEGRAM_BOT_TOKEN) {
    return NextResponse.json({ error: "Приём заявок временно недоступен." }, { status: 503 });
  }

  const launch = await auth.supabase.rpc("battle_pass_launch");
  if (launch.error || !launch.data) {
    return NextResponse.json({ error: "Приём заявок временно недоступен." }, { status: 503 });
  }
  if (Date.parse(launch.data) > Date.now()) {
    return NextResponse.json({ error: "Колесо удачи ещё закрыто." }, { status: 409 });
  }

  if (Number(request.headers.get("content-length")) > 6 * 1024 * 1024) {
    return NextResponse.json({ error: "Скриншот должен быть до 5 МБ." }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const photo = await readReviewPhoto(form?.get("screenshot") ?? null);
  if (!photo) {
    return NextResponse.json({ error: "Прикрепите скриншот в формате PNG, JPG или WebP до 5 МБ." }, { status: 400 });
  }

  const { data, error } = await auth.supabase.from("lucky_wheel_reviews")
    .insert({ account_id: auth.userId, screenshot: photo.image, screenshot_hash: photo.hash })
    .select("id").single();
  if (error?.code === "23505") {
    return NextResponse.json({ error: "У вас уже есть заявка на проверке или этот скриншот уже отправлен." }, { status: 409 });
  }
  if (error) {
    console.error("Could not store the 2GIS review request", error);
    return NextResponse.json({ error: "Не удалось отправить заявку. Попробуйте ещё раз." }, { status: 503 });
  }

  after(async () => {
    try {
      const bot = getClientBot();
      if (!bot) return;
      await sendReviewToModerator(bot.api, {
        id: data.id, screenshot: photo.image,
      }, auth.user.display_name);
    } catch (notifyError) {
      // The request is already in the queue and can always be opened with /reviews.
      console.error("Could not send the 2GIS review to Telegram", notifyError);
    }
  });

  return NextResponse.json({ status: "pending" }, { status: 201 });
}
