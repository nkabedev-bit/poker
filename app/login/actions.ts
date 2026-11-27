"use server";

import { redirect } from "next/navigation";
import { hasPublicEnv } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Where to go once signed in: a path on this site the sign-in was asked from, such as the
 * grand final's control page. Anything else — another site, a protocol-relative "//"
 * address — falls back to the admin panel.
 */
function readNextPath(value: FormDataEntryValue | null) {
  const path = String(value ?? "");
  return /^\/(?![/\\])[\w\-/]*$/.test(path) ? path : "/admin/settings";
}

export async function signInWithPassword(formData: FormData) {
  if (!hasPublicEnv()) {
    redirect("/login?error=missing_env");
  }

  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  const nextPath = readNextPath(formData.get("next"));

  if (error) {
    const keepNext = nextPath === "/admin/settings" ? "" : `&next=${encodeURIComponent(nextPath)}`;
    redirect(`/login?error=invalid_credentials${keepNext}`);
  }

  redirect(nextPath);
}
