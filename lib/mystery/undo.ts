import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { appendFreeEntryGrant } from "@/lib/google-sheets";
import type { TournamentPlayer } from "@/lib/timer/types";
import { isScreenAward } from "./screen";

export async function undoScreenElimination(
  db: SupabaseClient,
  tournamentId: string,
  log: { id: string; killers: unknown },
  mode: "none" | "single" | "double",
) {
  const { data, error } = await db.rpc("undo_screen_elimination", {
    tid: tournamentId, log_id: log.id, restore_mode: mode,
  });
  if (!error && mode === "none" && Array.isArray(log.killers)) {
    for (const award of log.killers.filter(isScreenAward)) {
      if (award.screenCard.kind !== "pass") continue;
      after(async () => {
        try {
          await appendFreeEntryGrant({ nickname: award.name, count: -award.screenCard.amount, source: "mystery" });
        } catch (sheetError) {
          console.error("Failed to log cancelled Mystery Bounty passes", sheetError);
        }
      });
    }
  }
  return { data: data as TournamentPlayer[], error };
}

/** A physical Joker can pay twice. Revoke the whole draw once, even after registration. */
export async function revokeGuestMysteryPasses(db: SupabaseClient, killers: unknown) {
  if (!Array.isArray(killers)) return;
  for (const award of killers) {
    if (typeof award?.guestPassId !== "string") continue;
    const { error } = await db.rpc("revoke_guest_mystery_passes", { prize_id: award.guestPassId });
    if (error) return error;
  }
}
