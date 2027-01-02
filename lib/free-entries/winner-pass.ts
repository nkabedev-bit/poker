import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { adjustFreeEntries, type FreeEntryChange } from "@/lib/free-entries/adjust";
import { notifyClientUser } from "@/lib/client-bot/notify";
import { formatPassGrantNotice } from "@/lib/free-entries/passes";
import { offerPassForNextSignup } from "@/lib/free-entries/pass-offer";
import { findTournamentWinner, WINNER_PASS_MESSAGE } from "@/lib/free-entries/winner";
import type { TournamentPlayer } from "@/lib/timer/types";

/**
 * The winner of every tournament takes a regular free pass home.
 *
 * A guest seat has a unique UUID for this game. Keep its prize until registration.
 */
export async function grantWinnerPass(supabase: SupabaseClient, players: TournamentPlayer[]) {
  const winner = findTournamentWinner(players);
  if (!winner) return;

  let granted = false;
  let passChange: FreeEntryChange | null = null;
  if (winner.accountId || winner.telegramId) {
    try {
      passChange = await adjustFreeEntries(supabase, {
        delta: 1,
        holder: { accountId: winner.accountId ?? null, telegramId: winner.telegramId ?? null },
        source: "win",
      });
      granted = passChange !== null;
    } catch (error) {
      console.error("Failed to grant the winner pass", error);
    }
  } else {
    const { error } = await supabase.from("guest_passes").upsert(
      { source: "win", source_id: winner.id, player_name: winner.name },
      { onConflict: "source,source_id", ignoreDuplicates: true },
    );
    if (error) console.error("Failed to save the guest winner pass", error);
  }

  try {
    const { appendFreeEntryGrant } = await import("@/lib/google-sheets");
    await appendFreeEntryGrant({ count: 1, nickname: winner.name, source: "win" });
  } catch (sheetError) {
    console.error("Failed to log the winner pass", sheetError);
  }

  if (!granted) return;

  if (winner.accountId) {
    try {
      const message = formatPassGrantNotice({
        baseMessage: WINNER_PASS_MESSAGE,
        evicted: passChange?.evicted,
        expiresAt: passChange?.expiresAt,
        newCount: passChange?.newAfter,
      });
      await notifyClientUser(supabase, winner.accountId, message);
    } catch (notifyError) {
      console.error("Failed to tell the winner about the pass", notifyError);
    }
  }

  // Asked after the congratulations, so the question reads as what to do with the prize.
  await offerPassForNextSignup(supabase, {
    accountId: winner.accountId ?? null,
    telegramId: winner.telegramId ?? null,
  });
}

export async function finalizeTournamentPasses(supabase: SupabaseClient, players: TournamentPlayer[]) {
  try {
    await grantWinnerPass(supabase, players);
  } finally {
    try {
      const { syncFreeEntryBalanceSheet } = await import("@/lib/google-sheets");
      await syncFreeEntryBalanceSheet(supabase);
    } catch (error) {
      console.error("Non-critical pass balance sheet sync error:", error);
    }
  }
}
