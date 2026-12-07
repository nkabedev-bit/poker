import { NextResponse } from "next/server";
import { z } from "zod";
import { requireClientTmaAuth } from "@/lib/client-tma/require-auth";

const plateAcknowledgement = z.object({ plateDrawId: z.string().uuid() });

export async function GET(request: Request) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  const [intro, plate] = await Promise.all([
    auth.supabase.rpc("lucky_wheel_intro", { p_account: auth.userId }),
    auth.supabase.rpc("read_lucky_wheel_plate_notice", { p_account: auth.userId }),
  ]);
  return NextResponse.json({
    show: !intro.error && intro.data === "show",
    pending: !intro.error && intro.data === "pending",
    plateDrawId: plate.error ? null : plate.data,
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  if (request.headers.get("content-type")?.includes("application/json")) {
    const body = plateAcknowledgement.safeParse(await request.json().catch(() => null));
    if (!body.success) return NextResponse.json({ error: "Некорректный выигрыш." }, { status: 400 });

    const { error } = await auth.supabase.from("lucky_wheel_draws")
      .update({ plate_notice_seen_at: new Date().toISOString() })
      .eq("account_id", auth.userId).eq("id", body.data.plateDrawId)
      .eq("prize", "plate").is("plate_notice_seen_at", null);
    if (error) return NextResponse.json({ error: "Не удалось сохранить ответ." }, { status: 503 });

    return new NextResponse(null, { status: 204 });
  }

  const { error } = await auth.supabase.from("lucky_wheel_achievements")
    .update({ intro_seen_at: new Date().toISOString() })
    .eq("account_id", auth.userId).gte("starting_count", 12).is("intro_seen_at", null);
  if (error) return NextResponse.json({ error: "Не удалось сохранить ответ." }, { status: 503 });

  return new NextResponse(null, { status: 204 });
}
