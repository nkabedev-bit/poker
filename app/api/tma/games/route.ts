import { NextResponse } from "next/server";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { deskGames } from "@/lib/games/store";

export async function GET(request: Request) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;
  return NextResponse.json({ games: await deskGames(auth.supabase) }, { headers: { "Cache-Control": "no-store" } });
}
