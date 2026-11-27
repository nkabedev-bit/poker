import "server-only";

import { hasPublicEnv } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Whether the request comes from a signed-in organiser — the same login the admin
 * panel asks for, which works in a phone's browser as well as on the laptop.
 *
 * The board is written with the service role, so this check is the only guard on the
 * control page and its API. A local demo run has no logins and lets everybody in, the
 * way `/admin` does there.
 */
export async function isFinalBoardAdmin(): Promise<boolean> {
  if (!hasPublicEnv()) return true;

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  return Boolean(data.user);
}
