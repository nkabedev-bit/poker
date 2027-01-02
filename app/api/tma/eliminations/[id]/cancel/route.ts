import { isScreenAward } from "@/lib/mystery/screen";
import { revokeGuestMysteryPasses, undoScreenElimination } from "@/lib/mystery/undo";
import { gameQuery, selectedGame } from "@/lib/games/scope";
import { after, NextResponse } from "next/server";
import { adjustFreeEntries } from "@/lib/free-entries/adjust";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { appendFreeEntryGrant, syncTournamentToSheets } from "@/lib/google-sheets";
import { withdrawFinalTablePosts } from "@/lib/knockouts/channel";
import { countMysteryPrizePasses, parseMysteryPrize } from "@/lib/mystery/prizes";
import { getProgressiveKnockoutsBefore } from "@/lib/tma/elimination-rollback";
import { loadTournamentExtras } from "@/lib/tournament-extras";
import type { TournamentPlayer } from "@/lib/timer/types";

type BountyLog = {
  channel_message_ids?: unknown;
  eliminated_id: string;
  finish_place: number | null;
  id: string;
  killers: unknown;
  players_before?: unknown;
  eliminated_name?: string | null;
  uses_reentry?: boolean | null;
  reentry_double?: boolean | null;
  mystery_bounty_points?: number | null;
  sheets_row_id?: number | null;
  sheets_sheet_name?: string | null;
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown error";
}

/**
 * Takes back the free entries a Mystery card paid out.
 *
 * Only asked for when the knockout itself was a misclick: a player who is re-entering
 * keeps what they won, so the caller decides and this runs on request.
 */
async function revokeMysteryPasses(
  supabase: SupabaseClient,
  log: BountyLog,
  players: TournamentPlayer[],
) {
  for (const killer of Array.isArray(log.killers) ? log.killers : []) {
    const item = killer as { id?: unknown; name?: unknown; guestPassId?: string; prize?: unknown };
    const prize = parseMysteryPrize(item.prize);
    const killerId = String(item.id ?? "");
    const nickname = String(item.name ?? "");
    const owner = players.find((player) => player.id === killerId) ?? null;
    const accountId = owner?.accountId ?? null;
    const telegramId = owner?.telegramId ?? null;

    // Both halves of a Joker go back, and a card that paid no pass gives nothing back.
    const passes = prize ? countMysteryPrizePasses(prize) : 0;
    for (let pass = 0; pass < passes; pass += 1) {
      // A player who joined through the web has no Telegram id, and the pass hangs on
      // their account like anybody else's.
      if (!item.guestPassId && (accountId || telegramId)) {
        try {
          await adjustFreeEntries(supabase, {
            delta: -1,
            holder: { accountId, telegramId },
            preferNew: true,
            source: "mystery",
          });
        } catch (error) {
          console.error("Failed to take the mystery bounty pass back", error);
        }
      }

      try {
        await appendFreeEntryGrant({
          count: -1,
          nickname,
          source: "mystery",
        });
      } catch (sheetError) {
        console.error("Failed to log the cancelled mystery bounty pass", sheetError);
      }
    }
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  const id = (await params).id;

  try {
    const { data: t } = await gameQuery(auth.supabase, "id").single();
    if (!t) return NextResponse.json({ error: "No tournament" }, { status: 404 });

    const { data: log, error } = await auth.supabase
      .from("bounty_log")
      .select("*")
      .eq("id", id)
      .eq("tournament_id", t.id)
      .single();

    if (error?.code === "PGRST116" || (!error && !log)) {
      return NextResponse.json({ error: "В этом турнире вылет не найден или уже отменён" }, { status: 404 });
    }
    if (error) throw error;

    const typedLog = log as BountyLog;
    const extras = await loadTournamentExtras(t.id, auth.supabase);
    if (selectedGame(auth.supabase) && !extras.players.some(p => p.id === typedLog.eliminated_id)) {
      return NextResponse.json({ error: "Игрока уже нет в составе этого турнира" }, { status: 409 });
    }
    const shotout = extras.settings.tournamentFormat === "shotout";
    if (extras.shotoutFinalStartedAt && extras.players.find((player) => player.id === typedLog.eliminated_id)?.shotoutTablePlace !== 1) {
      return NextResponse.json({ error: "Первый этап Shotout уже завершён" }, { status: 409 });
    }
    const isProgressiveBounty = extras.settings.bountyType === "progressive";
    const body = await request.json().catch(() => ({}));

    const linked = selectedGame(auth.supabase);
    const screenDraw = Array.isArray(typedLog.killers) && isScreenAward(typedLog.killers[0]);
    const { error: rpcError } = screenDraw
      ? await undoScreenElimination(auth.supabase, t.id, typedLog, "none")
      : linked
        ? await auth.supabase.rpc("undo_game_elimination", {
            p_game: t.id, p_log: id, p_victim_progressive: getProgressiveKnockoutsBefore(typedLog),
          })
        : await auth.supabase.rpc(shotout ? "cancel_shotout_elimination" : "cancel_player_elimination", {
            p_tournament_id: t.id,
            p_eliminated_id: typedLog.eliminated_id,
            p_finish_place: typedLog.finish_place,
            p_killers: typedLog.killers,
            p_mystery_points: typedLog.mystery_bounty_points ?? 0,
            p_uses_reentry: typedLog.uses_reentry ?? false,
            p_players_before: null,
            p_reentry_double: typedLog.reentry_double ?? false,
            p_progressive: isProgressiveBounty,
            p_victim_progressive: getProgressiveKnockoutsBefore(typedLog),
          });

    if (rpcError?.code === "PT409") return NextResponse.json({ error: rpcError.message }, { status: 409 });
    if (rpcError) throw rpcError;

    // A misclick takes the prize back; a knockout undone because the player is
    // re-entering leaves it with them.
    if (!screenDraw && body?.revoke_passes === true) {
      const guestError = await revokeGuestMysteryPasses(auth.supabase, typedLog.killers);
      if (guestError) return NextResponse.json({ error: guestError.message }, { status: guestError.code === "PT409" ? 409 : 500 });
      await revokeMysteryPasses(auth.supabase, typedLog, extras.players);
    }

    if (!screenDraw && !linked) {
      const { error: deleteError } = await auth.supabase
        .from("bounty_log")
        .delete()
        .eq("id", id)
        .eq("tournament_id", t.id);

      if (deleteError) throw deleteError;
    }

    // A knockout that did not happen comes off the club's channel too.
    after(() => withdrawFinalTablePosts(typedLog.channel_message_ids));

    after(async () => {
      try {
        await syncTournamentToSheets(auth.supabase, t.id);
      } catch (sheetError) {
        console.error("Non-critical cancel sheets sync error:", sheetError);
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    console.error("Cancel elimination outer catch error:", err);
    return NextResponse.json({ error: getErrorMessage(err) }, { status: 500 });
  }
}
