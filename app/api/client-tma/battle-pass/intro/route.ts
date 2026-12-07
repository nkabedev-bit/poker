import { NextResponse } from "next/server";
import { requireClientTmaAuth } from "@/lib/client-tma/require-auth";

export async function GET(request: Request) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  const { data, error } = await auth.supabase.rpc("lucky_wheel_intro", { p_account: auth.userId });
  if (error) return NextResponse.json({ show: false });

  return NextResponse.json({ show: data === "show", pending: data === "pending" });
}

export async function POST(request: Request) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  const { error } = await auth.supabase.from("lucky_wheel_achievements")
    .update({ intro_seen_at: new Date().toISOString() })
    .eq("account_id", auth.userId).gte("starting_count", 12).is("intro_seen_at", null);
  if (error) return NextResponse.json({ error: "Не удалось сохранить ответ." }, { status: 503 });

  return new NextResponse(null, { status: 204 });
}
