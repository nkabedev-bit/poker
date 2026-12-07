"use server";

import { redirect } from "next/navigation";
import { hasPublicEnv } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function signInWithPassword(formData: FormData) {
  const analytics = formData.get("next") === "analytics";
  const next = analytics ? "&next=analytics" : "";
  if (!hasPublicEnv()) {
    redirect(`/login?error=missing_env${next}`);
  }

  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    redirect(`/login?error=invalid_credentials${next}`);
  }

  redirect(analytics ? "/analytics" : "/admin/settings");
}
