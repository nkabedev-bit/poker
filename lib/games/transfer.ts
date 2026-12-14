import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadTournamentExtras } from "@/lib/tournament-extras";
import { isGameId, selectedGame } from "./scope";

export async function verifyTransfer(
  db: SupabaseClient,
  body: { sourceGame?: string; sourcePlayer?: string; name?: string },
  accountId: string | null,
) {
  if (!body.sourceGame && !body.sourcePlayer) return true;
  if (!selectedGame(db) || !body.sourceGame || !isGameId(body.sourceGame) || body.sourceGame === selectedGame(db)) return false;
  const source = await loadTournamentExtras(body.sourceGame, db);
  const player = source.players.find(p => p.id === body.sourcePlayer);
  return player?.status === "eliminated" && player.name === body.name && (player.accountId ?? null) === accountId;
}

export function gameConflict(error: unknown) {
  const err = error as { code?: string; message?: string } | null;
  return err?.code === "PT409" ? err.message : null;
}
