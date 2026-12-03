import "server-only";

import { hasPublicEnv } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function hasMusicAdminSession() {
  if (!hasPublicEnv()) return false;
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  return !error && Boolean(user && (
    user.app_metadata.role === "admin" ||
    (user.email_confirmed_at && adminEmail && user.email?.toLowerCase() === adminEmail)
  ));
}
