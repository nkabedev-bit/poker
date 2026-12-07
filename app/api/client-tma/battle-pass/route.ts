import { randomInt } from "node:crypto";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { requireClientTmaAuth } from "@/lib/client-tma/require-auth";
import { hasWheelPrizeNotice, sendWheelPrizeNotices } from "@/lib/battle-pass/prize-notices";

export async function GET(request: Request) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  const { data, error } = await auth.supabase.rpc("read_battle_pass", { p_account: auth.userId });
  if (error) {
    console.error("Failed to load Battle Pass", error);
    return NextResponse.json({ error: "Не удалось загрузить прогресс" }, { status: 503 });
  }
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const requestId = z.string().uuid().safeParse(body?.requestId);
  if (!requestId.success) return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 });

  const { data, error } = await auth.supabase.rpc("spin_lucky_wheel", {
    p_account: auth.userId,
    p_request: requestId.data,
    p_roll: randomInt(10_000),
  });
  if (error) {
    console.error("Failed to spin the wheel", error);
    return NextResponse.json({ error: "Не удалось прокрутить колесо. Попробуйте ещё раз." }, { status: 503 });
  }
  if (data.error === "closed") return NextResponse.json({ error: "Колесо ещё закрыто" }, { status: 409 });
  if (data.error === "no_spins") {
    return NextResponse.json({ error: "Спины закончились", spins: 0 }, { status: 409 });
  }
  if (data.error) return NextResponse.json({ error: "Аккаунт не найден" }, { status: 404 });

  if (hasWheelPrizeNotice(data.prize)) {
    after(async () => {
      try {
        await sendWheelPrizeNotices(auth.supabase, { accountId: auth.userId, requestId: requestId.data });
      } catch (issue) {
        console.error("Could not send wheel prize notices", issue);
      }
    });
  }

  return NextResponse.json(data);
}
