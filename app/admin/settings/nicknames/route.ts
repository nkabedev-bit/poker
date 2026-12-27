import { hasPublicEnv } from "@/lib/env";
import { buildNicknameKey } from "@/lib/players/nickname-key";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const key = buildNicknameKey(new URL(request.url).searchParams.get("q") ?? "");
  if (!hasPublicEnv() || key.length < 2 || key.length > 80) return Response.json([]);

  const db = await createSupabaseServerClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return Response.json([], { status: 401 });

  const { data, error } = await db.from("client_bot_users")
    .select("display_name")
    .like("nickname_key", `%${key}%`)
    .order("display_name")
    .limit(12);
  if (error) return Response.json([], { status: 503 });
  return Response.json(data.map(row => row.display_name).filter(Boolean), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
