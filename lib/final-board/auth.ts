import "server-only";

import { readCookie } from "@/lib/auth/session";
import { hasPublicEnv } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { TMA_SESSION_COOKIE } from "@/lib/tma/web-session";

/**
 * Whether the request comes from somebody allowed to run the grand final: a floor at
 * the desk — Telegram's signed init data, or the browser desk's password, the same
 * sign-in as the rest of the mini-app — or an organiser signed in to the admin panel.
 *
 * The board is written with the service role, so this check is the only guard on its
 * API. A local demo run has no logins and lets everybody in, the way `/admin` does.
 */
export async function isFinalBoardAdmin(request?: Request): Promise<boolean> {
  if (!hasPublicEnv()) return true;

  const fromDesk =
    request && (request.headers.get("X-Telegram-Init-Data") || readCookie(request, TMA_SESSION_COOKIE));
  if (request && fromDesk) {
    const desk = await requireTmaAuth(request, { floorOnly: true });
    if (!desk.error) return true;
  }

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  return Boolean(data.user);
}
