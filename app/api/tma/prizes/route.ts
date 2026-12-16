import { NextResponse } from "next/server";
import { z } from "zod";
import { physicalPrizeOrder, type PrizeWin } from "@/lib/battle-pass/physical-prizes";
import { readAllPages } from "@/lib/supabase/read-all-pages";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { WHEEL_PRIZE_ADMIN_ID } from "@/lib/tma/roles";

const firstDay = "2026-12-07T00:00:00+03:00";
const change = z.object({ id: z.uuid(), issued: z.boolean() }).strict();

async function requirePrizeAdmin(request: Request) {
  const auth = await requireTmaAuth(request, { floorOnly: true });
  if (auth.error) return auth;
  if (auth.userId !== WHEEL_PRIZE_ADMIN_ID) {
    return { error: NextResponse.json({ error: "Нет доступа к выдаче призов" }, { status: 403 }) };
  }
  return auth;
}

type Draw = Omit<PrizeWin, "player_name"> & {
  player_name: string | null;
  client_bot_users: { display_name: string | null } | null;
};

export async function GET(request: Request) {
  const auth = await requirePrizeAdmin(request);
  if (auth.error) return auth.error;
  try {
    const rows = await readAllPages<Draw>((from, to) => auth.supabase.from("lucky_wheel_draws")
      .select("id, prize, player_name, created_at, issued_at, client_bot_users(display_name)")
      .in("prize", physicalPrizeOrder)
      .gte("created_at", firstDay)
      .order("created_at").order("id").range(from, to));

    const wins = rows.map(({ client_bot_users, player_name, ...win }) => ({
      ...win,
      player_name: player_name?.trim() || client_bot_users?.display_name?.trim() || "Игрок без ника",
    }));
    return NextResponse.json({ wins }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Could not read wheel prizes", error);
    return NextResponse.json({ error: "Не удалось загрузить призы" }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const auth = await requirePrizeAdmin(request);
  if (auth.error) return auth.error;
  const input = change.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Проверьте данные" }, { status: 400 });

  const { id, issued } = input.data;
  const { data, error } = await auth.supabase.from("lucky_wheel_draws")
    .update({ issued_at: issued ? new Date().toISOString() : null })
    .eq("id", id)
    .in("prize", physicalPrizeOrder)
    .gte("created_at", firstDay)
    .select("id, issued_at").maybeSingle();
  if (error) {
    console.error("Could not update wheel prize", error);
    return NextResponse.json({ error: "Не удалось сохранить отметку" }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: "Выигрыш не найден" }, { status: 404 });
  return NextResponse.json(data);
}
