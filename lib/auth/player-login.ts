import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSessionToken, SESSION_COOKIE, SESSION_MAX_AGE_SECONDS } from "@/lib/auth/session";

export async function playerLoginResponse(supabase: SupabaseClient, accountId: string, secret: string) {
  const { data: account, error: accountError } = await supabase
    .from("client_bot_users")
    .select("id, profile_submitted_at")
    .eq("id", accountId)
    .maybeSingle();

  if (accountError) {
    console.error("Failed to load account for login:", accountError.message);
    return NextResponse.json({ error: "Не удалось войти" }, { status: 500 });
  }

  if (!account) {
    return NextResponse.json({ error: "Аккаунт не найден" }, { status: 403 });
  }

  const typedAccount = account as { id: string; profile_submitted_at: string | null };
  const landingPath = typedAccount.profile_submitted_at ? "/client" : "/client/onboarding";

  const response = NextResponse.json({ redirect: landingPath });
  response.cookies.set(SESSION_COOKIE, createSessionToken(typedAccount.id, secret), {
    httpOnly: true,
    maxAge: SESSION_MAX_AGE_SECONDS,
    path: "/",
    sameSite: "lax",
    secure: true,
  });

  return response;
}
