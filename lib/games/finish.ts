import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { mergeTournamentExtras } from "@/lib/tournament-extras-shared";
import { getFinishTournamentExtrasPatch } from "@/lib/timer/lifecycle";
import { saveTournamentResults } from "@/lib/results/store";
import { recordEveningDebts } from "@/lib/debts/store";
import { getFinancePrices } from "@/lib/finance/player-charge";
import { finalizeTournamentPasses } from "@/lib/free-entries/winner-pass";
import { syncAttendanceSheet, syncCancellationsSheet } from "@/lib/google-sheets";
import { broadcastPublicState } from "@/lib/realtime/broadcast";
import { selectedGame } from "./scope";

export const finishRetry = "Не удалось подтвердить сохранение итогов. Обновите таймер и повторите завершение, если оно доступно.";

// Both the floor and the automatic last knockout use the same frozen roster.
// All records are upserted by the original start key. Only the transaction
// that actually released the roster can schedule a winner's pass.
export async function finishLinkedGame(db: SupabaseClient, game: string, publicToken: string) {
  if (selectedGame(db) !== game) throw Error("Выберите турнир");
  const { data, error } = await db.rpc("freeze_game", { p_game: game });
  if (error) throw error;
  if (data === null) return;
  const extras = mergeTournamentExtras(data);
  const { players, settings } = extras;
  if (!settings.sheetsSessionStartedAt) throw Error("Не удалось определить время старта");
  const service = createSupabaseAdminClient();
  try {
    await saveTournamentResults({
      extras, includeUnranked:true, players, supabase:service, tournamentId:game,
    });
    await recordEveningDebts({
      gameStartedAt:settings.sheetsSessionStartedAt, players, prices:getFinancePrices(settings),
      supabase:service, tournamentId:game,
    });
    const result = await service.rpc("settle_game", {
      p_game:game, p_patch:getFinishTournamentExtrasPatch(players,new Date(),extras),
    });
    if (result.error) throw result.error;
    if (result.data === true) {
      after(() => finalizeTournamentPasses(service, players));
      after(async () => {
        try {
          await syncAttendanceSheet(service);
          await syncCancellationsSheet(service);
        } catch (error) {
          console.error("Failed to refresh attendance after finish", error);
        }
      });
    }
  } finally {
    await broadcastPublicState(publicToken);
  }
}
