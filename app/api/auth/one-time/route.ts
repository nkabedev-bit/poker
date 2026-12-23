import { createClient } from "@supabase/supabase-js";
import { getServerEnv } from "@/lib/env";
import { hashLoginLink } from "@/lib/auth/one-time";
import { playerLoginResponse } from "@/lib/auth/player-login";

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return new Response(null, { status: 415 });
  }
  const body = await request.json().catch(() => null);
  const token = body?.token;
  if (typeof token !== "string" || !/^[\w-]{43}$/.test(token)) {
    return new Response(null, { status: 400 });
  }
  const env = getServerEnv();
  if (!env.SESSION_SECRET) return new Response(null, { status: 503 });
  const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  // DELETE ... RETURNING gives only one concurrent request the account id.
  const { data, error } = await db.from("client_login_links")
    .delete()
    .eq("token_hash", hashLoginLink(token))
    .gt("expires_at", new Date().toISOString())
    .select("account_id")
    .maybeSingle();
  if (error) return new Response(null, { status: 503 });
  if (!data) return new Response(null, { status: 401 });
  return playerLoginResponse(db, data.account_id, env.SESSION_SECRET);
}
