import "server-only";

import { hasPublicEnv } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function readAdminSession(): Promise<"signed-out" | "forbidden" | "admin"> {
  if (!hasPublicEnv()) return "signed-out";
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return "signed-out";

  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  return user.app_metadata.role === "admin" ||
    (user.email_confirmed_at && adminEmail && user.email?.toLowerCase() === adminEmail)
    ? "admin" : "forbidden";
}
