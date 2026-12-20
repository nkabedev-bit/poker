import { isScreenAward } from "@/lib/mystery/screen";
import { revokeGuestMysteryPasses, undoScreenElimination } from "@/lib/mystery/undo";
import { gameQuery, selectedGame } from "@/lib/games/scope";
import { after, NextResponse } from "next/server";
import { syncTournamentToSheets } from "@/lib/google-sheets";
import { broadcastPublicState } from "@/lib/realtime/broadcast";
import { readAddonChips } from "@/lib/timer/addons";
import { isSeatAtTable, nameSeat, readTableFormats } from "@/lib/tables/seating";
import {
  buildNumbersExhaustedMessage,
  ensureRegistrationNumber,
  isRegistrationNumbersExhaustedError,
} from "@/lib/tournament-player-registration";
import { withdrawFinalTablePosts } from "@/lib/knockouts/channel";
import { insertBountyLogRecord } from "@/lib/tma/bounty-log";
import { getProgressiveKnockoutsBefore, type EliminationRollbackLog } from "@/lib/tma/elimination-rollback";
import { resolveReentryEligibility } from "@/lib/tma/reentry-eligibility";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { loadTimerContext } from "@/lib/tma/timer-context";
import { loadTournamentExtras } from "@/lib/tournament-extras";
import type { TournamentPlayer } from "@/lib/timer/types";

type BountyLog = EliminationRollbackLog & {
  bounty_split?: boolean | null;
  channel_message_ids?: unknown;
  eliminated_name?: string | null;
  id: string;
  sheets_row_id?: number | null;
  sheets_sheet_name?: string | null;
};

// How the admin explains an eliminated player coming back: a mistaken knockout is
// erased outright, while a re-entry keeps the knockout on record (bounty stays paid)
// and credits the player with a re-entry — that is what the bot and the sheet read.
const RESTORE_REENTRY_MODES = ["none", "single", "double"] as const;
type RestoreReentryMode = (typeof RESTORE_REENTRY_MODES)[number];

function getRestoreReentryMode(value: unknown): RestoreReentryMode | null {
  if (value === undefined || value === null) return "none";
  return RESTORE_REENTRY_MODES.includes(value as RestoreReentryMode)
    ? (value as RestoreReentryMode)
    : null;
}

// The killers keep the bounty chips they were paid for this knockout, so re-recording
// it as a re-entry must hand out exactly the same award: shares sum to 1, which makes
// the total award the sum of the per-killer chips already stored in the log.
function getLoggedBountyChipAward(killers: unknown) {
  if (!Array.isArray(killers)) return 0;

  return killers.reduce((total: number, killer) => {
    const chips = Number((killer as { bountyChips?: unknown })?.bountyChips ?? 0);
    return Number.isFinite(chips) && chips > 0 ? total + chips : total;
  }, 0);
}

function getTableNumber(value: unknown) {
  const tableNumber = Number(value);
  return Number.isInteger(tableNumber) && tableNumber > 0 ? tableNumber : null;
}

function getSeatNumber(value: unknown) {
  const seatNumber = Number(value);
  return Number.isInteger(seatNumber) && seatNumber > 0 ? seatNumber : null;
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  const { data: t } = await gameQuery(auth.supabase, "id")
    .single();

  if (!t) return NextResponse.json({ error: "No tournament" }, { status: 404 });

  const id = (await params).id;

  const { error: rpcError } = await auth.supabase.rpc("delete_tournament_player", {
    p_tournament_id: t.id,
    p_player_id: id,
  });

  if (rpcError) throw rpcError;

  return new NextResponse(null, { status: 204 });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  const { data: t } = await gameQuery(auth.supabase, "id, public_token")
    .single();

  if (!t) return NextResponse.json({ error: "No tournament" }, { status: 404 });

  const body = await request.json();
  const action = String(body.action ?? "");

  const id = (await params).id;
  const extras = await loadTournamentExtras(t.id, auth.supabase);
  const shotout = extras.settings.tournamentFormat === "shotout";

  if (action === "restore_player") {
    const player = extras.players.find((item) => item.id === id);
    if (!player) {
      return NextResponse.json({ error: "Player not found" }, { status: 404 });
    }
    if (player.status !== "eliminated") {
      return NextResponse.json({ error: "Player is not eliminated" }, { status: 409 });
    }

    const reentryMode = getRestoreReentryMode(body.reentry);
    if (!reentryMode) {
      return NextResponse.json({ error: "Unknown reentry mode" }, { status: 400 });
    }
    if (extras.shotoutFinalStartedAt && (player.shotoutTablePlace !== 1 || reentryMode !== "none")) {
      return NextResponse.json({ error: "Первый этап и ре-энтри Shotout уже завершены" }, { status: 409 });
    }

    // Refuse an impossible re-entry before anything is rolled back, so a rejected
    // request leaves the player eliminated instead of half-restored.
    let reentryDouble = false;
    if (reentryMode !== "none") {
      const { blindLevels, timerState } = await loadTimerContext(auth.supabase, t.id);
      const eligibility = resolveReentryEligibility({
        blindLevels,
        now: new Date(),
        player,
        requestedDouble: reentryMode === "double",
        requestedReentry: true,
        settings: extras.settings,
        timerState,
      });

      if (!eligibility.usesReentry) {
        const reentryLimitReached =
          extras.settings.bountyType !== "wanted" &&
          extras.settings.bountyType !== "progressive" &&
          Math.max(0, Number(player.rebuys ?? 0)) >= Math.max(1, Number(extras.settings.maxReentries ?? 1));

        return NextResponse.json(
          {
            error: !extras.settings.reentryEnabled
              ? "Ре-энтри отключён в настройках турнира"
              : reentryLimitReached
                ? "Игрок уже использовал все ре-энтри"
                : "Окно ре-энтри уже закрыто",
          },
          { status: 409 },
        );
      }
      if (reentryMode === "double" && !eligibility.reentryDouble) {
        return NextResponse.json(
          { error: "Двойной ре-энтри недоступен на текущем уровне" },
          { status: 409 },
        );
      }

      reentryDouble = eligibility.reentryDouble;
    }

    const { data: log, error: logError } = await auth.supabase
      .from("bounty_log")
      .select("*")
      .eq("tournament_id", t.id)
      .eq("eliminated_id", id)
      .order("recorded_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (logError) throw logError;
    if (!log) {
      return NextResponse.json({ error: "Elimination not found" }, { status: 404 });
    }

    const typedLog = log as BountyLog;

    if (Array.isArray(typedLog.killers) && isScreenAward(typedLog.killers[0])) {
      const result = await undoScreenElimination(auth.supabase, t.id, typedLog, reentryMode);
      if (result.error) {
        return NextResponse.json({ error: result.error.message }, { status: result.error.code === "PT409" ? 409 : 500 });
      }
      after(() => withdrawFinalTablePosts(typedLog.channel_message_ids));
      after(async () => {
        try { await syncTournamentToSheets(auth.supabase, t.id); }
        catch (error) { console.error("Failed to sync Mystery Bounty restore", error); }
      });
      return NextResponse.json({ player: result.data.find(item => item.id === id) ?? null });
    }

    // Claimed before anything is rolled back: two admins opening the same eliminated
    // player and both tapping "вернуть в игру" used to undo the knockout twice — every
    // finish place behind them shifted twice, and a re-entry was recorded for each tap,
    // with the killers paid their bounty over again. Whoever marks the row first does
    // the work; the second request finds nothing to claim and says so.
    const { data: claimed, error: claimError } = await auth.supabase
      .from("bounty_log")
      .update({ cancelled: true })
      .eq("id", typedLog.id)
      .eq("tournament_id", t.id)
      .eq("cancelled", false)
      .select("id");

    if (claimError) throw claimError;
    if (!claimed || claimed.length === 0) {
      return NextResponse.json(
        { error: "Игрока уже возвращают в игру — обновите список" },
        { status: 409 },
      );
    }

    const isProgressiveBounty = extras.settings.bountyType === "progressive";
    const { data: updatedPlayers, error: rpcError } = await auth.supabase.rpc(shotout ? "cancel_shotout_elimination" : "cancel_player_elimination", {
      p_tournament_id: t.id,
      p_eliminated_id: id,
      p_finish_place: typedLog.finish_place,
      p_killers: typedLog.killers,
      p_mystery_points: typedLog.mystery_bounty_points ?? 0,
      p_uses_reentry: typedLog.uses_reentry ?? false,
      p_players_before: null,
      p_reentry_double: typedLog.reentry_double ?? false,
      p_progressive: isProgressiveBounty,
      p_victim_progressive: getProgressiveKnockoutsBefore(typedLog),
    });

    if (rpcError && (shotout || selectedGame(auth.supabase))) {
      await auth.supabase.from("bounty_log").update({ cancelled: false }).eq("id", typedLog.id);
      if (rpcError.code === "PT409") return NextResponse.json({ error: rpcError.message }, { status: 409 });
    }
    if (rpcError) throw rpcError;

    if (reentryMode === "none") {
      const guestError = await revokeGuestMysteryPasses(auth.supabase, typedLog.killers);
      if (guestError) return NextResponse.json({ error: guestError.message }, { status: guestError.code === "PT409" ? 409 : 500 });
    }
    const playersList = updatedPlayers as TournamentPlayer[];
    let updatedPlayer = playersList.find((item) => item.id === id) ?? null;

    const { error: deleteError } = await auth.supabase
      .from("bounty_log")
      .delete()
      .eq("id", typedLog.id)
      .eq("tournament_id", t.id);

    if (deleteError) throw deleteError;

    // The place is no longer taken — a mistake or a re-entry — so whatever the club's
    // channel was told about it comes down.
    after(() => withdrawFinalTablePosts(typedLog.channel_message_ids));

    if (reentryMode !== "none") {
      // The knockout itself stands — it is re-recorded as a re-entry, keeping the
      // killers' bounty and mystery points untouched while the player comes back with
      // rebuys (and doubleRebuys for an x2) incremented.
      try {
        const bountyChipAward = getLoggedBountyChipAward(typedLog.killers);
        const mysteryPoints = Number(typedLog.mystery_bounty_points ?? 0) || 0;

        const { data: rpcResult, error: recordError } = await auth.supabase.rpc(
          shotout ? "record_shotout_elimination" : "record_player_elimination",
          {
            p_tournament_id: t.id,
            p_eliminated_id: id,
            p_killers: typedLog.killers ?? [],
            p_bounty_chip_award: bountyChipAward,
            p_mystery_points: mysteryPoints,
            p_uses_reentry: true,
            p_is_bounty: extras.settings.isBounty,
            p_reentry_double: reentryDouble,
            p_progressive: isProgressiveBounty,
          },
        );

        if (recordError) throw recordError;

        const { players: playersAfterReentry } = rpcResult as { players: TournamentPlayer[] };
        updatedPlayer = playersAfterReentry.find((item) => item.id === id) ?? updatedPlayer;

        await insertBountyLogRecord(auth.supabase, {
          tournament_id: t.id,
          eliminated_id: id,
          eliminated_name: typedLog.eliminated_name ?? player.name,
          finish_place: null,
          bounty_split: Boolean(typedLog.bounty_split),
          client_request_id: null,
          killers: typedLog.killers ?? [],
          mystery_bounty_points: mysteryPoints,
          players_after: playersAfterReentry,
          players_before: playersList,
          recorded_by: auth.userId,
          uses_reentry: true,
          reentry_double: reentryDouble,
        });
      } catch (reentryError) {
        console.error("Failed to record re-entry on player restore:", reentryError);
        return NextResponse.json(
          {
            error: "Игрок возвращён в игру, но ре-энтри НЕ записан. Отметьте его вручную.",
            player: updatedPlayer,
          },
          { status: 500 },
        );
      }
    }

    after(async () => {
      try {
        await syncTournamentToSheets(auth.supabase, t.id);
      } catch (sheetError) {
        console.error("Non-critical player restore sheets sync error:", sheetError);
      }
    });

    return NextResponse.json({ player: updatedPlayer });
  }

  /**
   * Moves a player to a named chair, not just to a table.
   *
   * The table on its own was never enough: the seat came with the card at the door, and
   * a guest the desk had to add by hand — because the queue had nobody to replace, or
   * because they walked in with a ticket and no sign-up — ended up at a table with no
   * chair of their own, invisible on everybody else's seating plan.
   *
   * The chair is claimed through the same locked RPC the door uses, so two admins cannot
   * send two players to one seat.
   */
  if (action === "move_seat") {
    const tableNumber = getTableNumber(body.table);
    const seatNumber = getSeatNumber(body.seat);
    const tablesCount = Math.max(1, Number(extras.settings.tablesCount ?? 1));
    const formats = readTableFormats(
      extras.settings.maxPlayersPerTable,
      extras.tableFormats,
      tablesCount,
    );

    if (!tableNumber || tableNumber > tablesCount) {
      return NextResponse.json({ error: "Выберите номер стола" }, { status: 400 });
    }
    if (!seatNumber || !isSeatAtTable(formats, tableNumber, seatNumber)) {
      return NextResponse.json({ error: "Выберите место за столом" }, { status: 400 });
    }

    const player = extras.players.find((item) => item.id === id);
    if (!player) return NextResponse.json({ error: "Player not found" }, { status: 404 });
    // A player who is out holds no chair — theirs went to the next walk-in the moment
    // they busted, and seating them again would take it back from whoever is in it.
    if (player.status !== "active") {
      return NextResponse.json({ error: "Игрок уже выбыл из турнира" }, { status: 409 });
    }

    const { data: seated, error: seatError } = await auth.supabase.rpc("seat_tournament_player", {
      p_tournament_id: t.id,
      p_player_id: id,
      p_table: tableNumber,
      p_seat: seatNumber,
    });

    if (seatError) {
      const message = String(seatError.message ?? "");
      // The RPC names whoever is in the chair, and so does the admin's screen: "занято"
      // without a name leaves them looking for a player they cannot see.
      const takenBy = message.match(/Seat already taken by (.+)$/)?.[1]?.trim();
      if (takenBy) {
        return NextResponse.json(
          {
            error: `Место ${nameSeat(formats, tableNumber, seatNumber)} за столом ${tableNumber} занято: ${takenBy}`,
          },
          { status: 409 },
        );
      }
      if (message.includes("Player not found")) {
        return NextResponse.json({ error: "Player not found" }, { status: 404 });
      }
      throw seatError;
    }

    // A chair always comes with a number. A walk-in typed in at the desk has none yet —
    // that is the whole reason they could not be put in the draw — so seating them here
    // issues one. A player who already has a number keeps it: the room has been calling
    // them by it all evening.
    const alreadyNumbered = Number(player.registrationNumber) > 0;
    if (alreadyNumbered && player.table && player.seat) {
      return NextResponse.json({ player: seated });
    }

    const seatedExtras = await loadTournamentExtras(t.id, auth.supabase);
    const stored = seatedExtras.players.find((item) => item.id === id) ?? seated;
    if (alreadyNumbered) return NextResponse.json({ player: stored });

    let numbered: TournamentPlayer | null = null;
    try {
      numbered = await ensureRegistrationNumber({
        extras: seatedExtras,
        playerId: id,
        supabase: auth.supabase,
        tournamentId: t.id,
      });
    } catch (error) {
      if (!isRegistrationNumbersExhaustedError(error)) throw error;

      // The chair is already theirs; only the number could not be given.
      return NextResponse.json(
        { error: buildNumbersExhaustedMessage(), player: stored },
        { status: 409 },
      );
    }

    // A number is what the club's sheets call a player: the game sheet lists them by it.
    if (numbered) {
      after(async () => {
        try {
          await syncTournamentToSheets(auth.supabase, t.id);
        } catch (sheetError) {
          console.error("Non-critical seating sheets sync error:", sheetError);
        }
      });
    }

    return NextResponse.json({ player: numbered ?? stored });
  }

  if (action === "move_table") {
    const tableNumber = getTableNumber(body.table);
    const tablesCount = Math.max(1, Number(extras.settings.tablesCount ?? 1));
    if (!tableNumber || tableNumber > tablesCount) {
      return NextResponse.json({ error: "Invalid table number" }, { status: 400 });
    }

    const { data: updatedPlayer, error: rpcError } = await auth.supabase.rpc("move_tournament_player", {
      p_tournament_id: t.id,
      p_player_id: id,
      p_table: tableNumber,
    });

    if (rpcError) throw rpcError;

    if (!updatedPlayer) {
      return NextResponse.json({ error: "Player not found" }, { status: 404 });
    }

    return NextResponse.json({ player: updatedPlayer });
  }

  // An addon ticked on the wrong player is taken back from the player card. The count
  // the admin saw travels with the request, so a repeated tap or a second admin on the
  // same screen cannot take off a second addon.
  if (action === "cancel_addon") {
    const expectedAddons = Number(body.expectedAddons);
    if (!Number.isInteger(expectedAddons) || expectedAddons < 1) {
      return NextResponse.json({ error: "expectedAddons must be positive integer" }, { status: 400 });
    }

    // With addons switched off none could have been handed out, so none is taken back.
    if (!extras.settings.addonEnabled) {
      return NextResponse.json({ error: "Addons disabled" }, { status: 400 });
    }

    const { data: updatedPlayer, error: rpcError } = await auth.supabase.rpc(
      "cancel_tournament_player_addon",
      { p_tournament_id: t.id, p_player_id: id, p_expected_addons: expectedAddons },
    );

    if (rpcError) {
      // The function is applied by hand, so a deploy can land before it exists.
      const missingFunction =
        rpcError.code === "PGRST202" ||
        String(rpcError.message ?? "").includes("cancel_tournament_player_addon");
      if (!missingFunction) throw rpcError;

      return NextResponse.json(
        { error: "Миграция 202609110001 не применена — отмена аддона не сохраняется" },
        { status: 500 },
      );
    }

    if (!updatedPlayer) {
      const exists = extras.players.some((player) => player.id === id);
      return NextResponse.json(
        { error: exists ? "Addon already cancelled" : "Player not found" },
        { status: exists ? 409 : 404 },
      );
    }

    // The addon column on the game sheet and the money tab both drop with it: the
    // finance sheet is rebuilt from the roster on every sync.
    after(async () => {
      await broadcastPublicState(t.public_token);
      try {
        await syncTournamentToSheets(auth.supabase, t.id);
      } catch (sheetError) {
        console.error("Non-critical addon cancel sheets sync error:", sheetError);
      }
    });

    return NextResponse.json({ player: updatedPlayer });
  }

  if (action !== "add_addon") {
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }

  if (!extras.settings.addonEnabled || extras.shotoutFinalStartedAt) {
    return NextResponse.json({ error: "Addons disabled" }, { status: 400 });
  }

  const chips = readAddonChips(extras.settings.addonChips);
  if (!chips) {
    return NextResponse.json({ error: "Addon chips not configured" }, { status: 400 });
  }
  if (body.expectedAddonChips !== undefined && body.expectedAddonChips !== chips) {
    return NextResponse.json({ error: "Addon settings changed" }, { status: 409 });
  }

  const { data: updatedPlayer, error: rpcError } = await auth.supabase.rpc("add_tournament_player_addon", {
    p_tournament_id: t.id,
    p_player_id: id,
    p_chips: chips,
  });

  if (rpcError?.code === "PT409") {
    return NextResponse.json({ error: rpcError.message }, { status: 409 });
  }
  if (rpcError) throw rpcError;

  if (!updatedPlayer) {
    const exists = extras.players.some((player) => player.id === id);
    return NextResponse.json(
      { error: exists ? "Addon limit reached" : "Player not found" },
      { status: exists ? 409 : 404 },
    );
  }

  // An addon changes both the sheet's addon column and the money owed, so the sheets are
  // refreshed here instead of waiting for the next elimination.
  after(async () => {
    await broadcastPublicState(t.public_token);
    try {
      await syncTournamentToSheets(auth.supabase, t.id);
    } catch (sheetError) {
      console.error("Non-critical addon sheets sync error:", sheetError);
    }
  });

  return NextResponse.json({ player: updatedPlayer });
}
