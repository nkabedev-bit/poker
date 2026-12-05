import type { SupabaseClient } from "@supabase/supabase-js";

export async function tryStartShotoutFinal(
  supabase: SupabaseClient,
  target: { tournamentId: string } | { publicToken: string },
) {
  const { data, error } = await supabase.rpc(
    "start_shotout_final",
    "tournamentId" in target ? { p_tournament_id: target.tournamentId } : { p_public_token: target.publicToken },
  );
  if (error && error.code !== "PGRST202") console.error("Failed to start the Shotout final", error);
  return data === true;
}
