import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

export async function readLudoplateExpirations(supabase: SupabaseClient, accountIds: string[]) {
  const expirations = new Map<string, string>();
  if (accountIds.length === 0) return expirations;

  const { data, error } = await supabase.rpc("lucky_wheel_plate_expirations", { p_accounts: accountIds });
  if (error) {
    if (error.code !== "PGRST202" && error.code !== "42883") {
      console.error("Could not read wheel plate expirations", error);
    }
    return expirations;
  }

  for (const row of (data ?? []) as Array<{ account_id: string; expires_at: string }>) {
    expirations.set(row.account_id, row.expires_at);
  }
  return expirations;
}
