import { asReveal, isScreenAward, mysteryScreenSchema, usesScreenDeck, type ScreenAward } from "@/lib/mystery/screen";
import { gameQuery, selectedGame } from "@/lib/games/scope";
import { finishLinkedGame, finishRetry } from "@/lib/games/finish";
import { after, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { insertBountyLogRecord } from "@/lib/tma/bounty-log";
import {
  appendFreeEntryGrant,
  syncAttendanceSheet,
  syncCancellationsSheet,
  syncTournamentToSheets,
} from "@/lib/google-sheets";
import { broadcastPublicState } from "@/lib/realtime/broadcast";
import { loadTournamentExtras, saveTournamentExtras } from "@/lib/tournament-extras";
import { getBountyChipAward, getDealerKnockoutChipAward, getEffectiveTimerState, getWantedBountyChipAward, resolveEffectiveBigBlind } from "@/lib/timer/calculate";
import {
  describeMysteryPrize,
  getMysteryPrizeChips,
  countMysteryPrizePasses,
  getMysteryPrizePoints,
  parseMysteryPrizes,
  type MysteryPrize,
} from "@/lib/mystery/prizes";
import { getPersistedPlayerLabel, isDealerLabel } from "@/lib/player-labels";
import { calculateTournamentItp, countItpPlayers } from "@/lib/itp";
import { DEALER_KNOCKOUT_POINTS, getProgressiveHeadPoints, WANTED_KNOCKOUT_POINTS } from "@/lib/pts-rating";
import { resolveReentryEligibility } from "@/lib/tma/reentry-eligibility";
import { getBountySpecial, specialBountyPoints } from "@/lib/timer/bounty-special";
import { loadTimerContext } from "@/lib/tma/timer-context";
import { tryStartShotoutFinal } from "@/lib/tma/shotout";
import { getShotoutScoring } from "@/lib/timer/shotout";
import { adjustFreeEntries } from "@/lib/free-entries/adjust";
import { offerPassForNextSignup } from "@/lib/free-entries/pass-offer";
import { finalizeTournamentPasses } from "@/lib/free-entries/winner-pass";
import { getFinishTournamentExtrasPatch } from "@/lib/timer/lifecycle";
import { getPointsBubblePlaces } from "@/lib/timer/points-bubble";
import { recordFinishedEveningDebts } from "@/lib/debts/store";
import { saveTournamentResults } from "@/lib/results/store";
import type { TournamentPlayer } from "@/lib/timer/types";
import { buildKnockoutBanner, KNOCKOUT_BANNER_HISTORY } from "@/lib/knockouts/banner";
import { announceFinalTableKnockout } from "@/lib/knockouts/channel";
import { loadPlayerAvatars } from "@/lib/players/avatars";

type Killer = {
  id: string;
  name: string;
  share: number;
};

/** A killer with what this knockout paid them — the shared award, or their own card. */
type KillerAward = Killer & {
  bountyChips: number;
  mysteryPoints: number;
  prize?: MysteryPrize;
  screenCard?: ScreenAward["screenCard"];
  prizeLabel?: string;
  guestPassId?: string;
  guestPassCount?: number;
};

const SAME_PLAYER_DUPLICATE_WINDOW_SECONDS = 30;

export type MysteryPassResult = {
  saved?: boolean;
  granted: boolean;
  count?: number;
  nickname: string;
};

/** The log trigger saves guest prizes. Existing accounts are credited directly. */
async function grantMysteryBountyPass(
  supabase: SupabaseClient,
  killer: { id: string; name: string },
  players: TournamentPlayer[],
): Promise<MysteryPassResult> {
  const seat = players.find((player) => player.id === killer.id);
  const by = seat?.accountId
    ? { column: "id", value: seat.accountId as string | number }
    : seat?.telegramId
      ? { column: "telegram_id", value: seat.telegramId as string | number }
      : null;
  let granted = false;

  if (by) {
    try {
      const change = await adjustFreeEntries(supabase, {
        delta: 1,
        holder:
          by.column === "id"
            ? { accountId: String(by.value) }
            : { telegramId: Number(by.value) },
        source: "mystery",
      });

      granted = change !== null;
    } catch (error) {
      console.error("Failed to grant the mystery bounty pass", error);
    }
  }

  try {
    await appendFreeEntryGrant({ count: 1, nickname: killer.name, source: "mystery" });
  } catch (sheetError) {
    console.error("Failed to log the mystery bounty pass", sheetError);
  }

  return { granted, nickname: killer.name };
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown error";
}

export async function POST(request: Request) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  try {
    const { data: t } = await gameQuery(auth.supabase, "id, public_token, registration_status").single();
    if (!t) return NextResponse.json({ error: "No tournament" }, { status: 404 });

    const body = await request.json();
    const { eliminated_id, bounty_split, client_request_id, killers, mystery_prizes, uses_reentry, reentry_double } = body;
    const clientRequestId = typeof client_request_id === "string" ? client_request_id.trim() : "";

    if (clientRequestId) {
      const { data: existingElimination } = await auth.supabase
        .from("bounty_log")
        .select("*")
        .eq("tournament_id", t.id)
        .eq("client_request_id", clientRequestId)
        .maybeSingle();

      if (existingElimination) {
        return NextResponse.json({ duplicate: true, elimination: existingElimination });
      }
    }

    const duplicateCutoff = new Date(Date.now() - SAME_PLAYER_DUPLICATE_WINDOW_SECONDS * 1000).toISOString();
    const { data: recentElimination } = await auth.supabase
      .from("bounty_log")
      .select("*")
      .eq("tournament_id", t.id)
      .eq("eliminated_id", eliminated_id)
      .eq("cancelled", false)
      .gte("recorded_at", duplicateCutoff)
      .order("recorded_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (recentElimination) {
      return NextResponse.json({ duplicate: true, elimination: recentElimination });
    }

    const extras = await loadTournamentExtras(t.id, auth.supabase);
    const eliminatedPlayer = extras.players.find(p => p.id === eliminated_id);
    if (!eliminatedPlayer) return NextResponse.json({ error: "Player not found" }, { status: 404 });
    if (eliminatedPlayer.status !== "active") {
      return NextResponse.json({ error: "Player already eliminated" }, { status: 409 });
    }

    const isBounty = extras.settings.isBounty;
    const screenDraw = usesScreenDeck(extras.settings);
    if ((body.mystery_screen !== undefined && body.mystery_screen !== screenDraw) ||
        (screenDraw && Array.isArray(mystery_prizes) && mystery_prizes.length)) {
      return NextResponse.json({ error: "Способ розыгрыша изменился. Откройте вылет заново." }, { status: 409 });
    }
    // Dealer Revenge: knockout points are computed server-side — a fixed award for
    // knocking out a player carrying the dealer label, nothing for anyone else. The
    // client-entered value is only trusted in Mystery mode, where the admin types in
    // the drawn mystery prize. Both the live label and the persistent per-nickname
    // store are checked so a label given mid-game by the bot command still counts.
    const isDealerRevenge = extras.settings.bountyType === "dealer";
    const eliminatedIsDealer =
      isDealerLabel(eliminatedPlayer.label) ||
      isDealerLabel(getPersistedPlayerLabel(extras.playerLabels, eliminatedPlayer.name));
    // Wanted Bounty: a player who already used at least one re-entry carries a bounty on
    // their head for the rest of the tournament; knocking them out pays fixed side points
    // plus a 3-big-blind stack reward. A first-bullet knockout pays 2 big blinds.
    const isWantedBounty = extras.settings.bountyType === "wanted";
    const eliminatedIsWanted = Math.max(0, Number(eliminatedPlayer.rebuys ?? 0)) > 0;
    // Progressive Bounty: the victim's head is worth the base price plus a step for
    // every knockout they scored on this bullet — computed server-side from the stored
    // cycle counter, never from the client.
    const isProgressiveBounty = extras.settings.bountyType === "progressive";
    // In Bounty special the count alone cannot price a player's knockouts. Record
    // the full price of every head in the existing per-knockout points ledger.
    const special = getBountySpecial(extras.settings);
    const specialPoints = specialBountyPoints(special, eliminatedPlayer.name);
    if (body.expected_special_points !== undefined && body.expected_special_points !== specialPoints) {
      return NextResponse.json({ error: "Награда изменилась. Откройте вылет заново." }, { status: 409 });
    }
    const mysteryBountyPoints = isDealerRevenge
      ? (eliminatedIsDealer ? DEALER_KNOCKOUT_POINTS : 0)
      : isWantedBounty
        ? (eliminatedIsWanted ? WANTED_KNOCKOUT_POINTS : 0)
        : isProgressiveBounty
          ? getProgressiveHeadPoints(eliminatedPlayer.progressiveKnockouts)
          : special ? specialPoints ?? Math.max(0, extras.pts.bountyPoints) : 0;
    const sanitizedKillers: Killer[] = isBounty && Array.isArray(killers)
      ? killers
        .map((killer: Partial<Killer>) => ({
          id: String(killer.id ?? ""),
          name: String(killer.name ?? ""),
          share: Number(killer.share ?? 0),
        }))
        .filter((killer) => killer.id && killer.share > 0)
      : [];
    if (special && sanitizedKillers.length > 0) {
      const ids = new Set(sanitizedKillers.map(killer => killer.id));
      const shares = sanitizedKillers.reduce((sum, killer) => sum + killer.share, 0);
      if (ids.has(eliminated_id) || ids.size !== sanitizedKillers.length || Math.abs(shares - 1) > 0.000001 ||
          sanitizedKillers.some(killer => !extras.players.some(p => p.id === killer.id && p.status === "active"))) {
        return NextResponse.json({ error: "Проверьте игроков и доли баунти" }, { status: 400 });
      }
    }
    if (screenDraw && (!sanitizedKillers.length || sanitizedKillers.length !== killers.length)) {
      return NextResponse.json({ error: "Выберите, кто выбил игрока" }, { status: 400 });
    }
    const { blindLevels, eventId, timerState } = await loadTimerContext(auth.supabase, t.id);
    const now = new Date();
    const { reentryDouble, usesReentry } = resolveReentryEligibility({
      blindLevels,
      now,
      player: eliminatedPlayer,
      requestedDouble: Boolean(reentry_double),
      requestedReentry: Boolean(uses_reentry),
      settings: extras.settings,
      timerState,
    });
    const currentTimerState = getEffectiveTimerState(timerState, blindLevels, now);
    // The big-blind stack reward for a knockout applies in STANDARD bounty and in
    // Progressive Bounty (both with the usual 2x-before-break / 1x-after formula, and in
    // Progressive on top of the head points), in Wanted Bounty for every knockout (3 big
    // blinds for a wanted victim, 2 for a regular one, on top of the side points) and in
    // Dealer Revenge for knocking out the dealer (3 big blinds on top of the side
    // points). In Mystery the individual cards determine the full award.
    const bountyChipAward =
      isBounty && sanitizedKillers.length > 0
        ? extras.settings.bountyType === "standard" || isProgressiveBounty
          ? getBountyChipAward(blindLevels, currentTimerState.currentLevelIndex)
          : isWantedBounty
            ? getWantedBountyChipAward(blindLevels, currentTimerState.currentLevelIndex, eliminatedIsWanted)
            : isDealerRevenge && eliminatedIsDealer
              ? getDealerKnockoutChipAward(blindLevels, currentTimerState.currentLevelIndex)
              : 0
        : 0;
    // Mystery Bounty: each killer draws their own card, so the award is per killer
    // instead of one number split by shares. Every other mode keeps the shared award,
    // written out per killer so the database never has to guess.
    const mysteryPrizeByKillerId = new Map(
      (!screenDraw && extras.settings.bountyType === "mystery"
        ? parseMysteryPrizes(mystery_prizes, sanitizedKillers.map((killer) => killer.id))
        : []
      ).map((entry) => [entry.killerId, entry.prize]),
    );
    const mysteryBigBlind = resolveEffectiveBigBlind(blindLevels, currentTimerState.currentLevelIndex);
    const manualAwards: KillerAward[] = sanitizedKillers.map((killer) => {
      const prize = mysteryPrizeByKillerId.get(killer.id);
      const seat = extras.players.find(player => player.id === killer.id);
      const passes = prize ? countMysteryPrizePasses(prize) : 0;

      return {
        ...killer,
        ...(passes && seat && !seat.accountId && !seat.telegramId
          ? { name: seat.name, guestPassId: crypto.randomUUID(), guestPassCount: passes }
          : {}),
        bountyChips: prize
          ? getMysteryPrizeChips(prize, mysteryBigBlind)
          : Number((killer.share * bountyChipAward).toFixed(6)),
        mysteryPoints: prize
          ? getMysteryPrizePoints(prize)
          : Number((killer.share * mysteryBountyPoints).toFixed(2)),
        ...(prize ? { prize, prizeLabel: describeMysteryPrize(prize) } : {}),
      };
    });
    // What the evening's knockout paid in points, for the log and for the rollback.
    const recordedMysteryPoints = mysteryPrizeByKillerId.size > 0
      ? Number(manualAwards.reduce((total, killer) => total + killer.mysteryPoints, 0).toFixed(2))
      : mysteryBountyPoints;

    const shotout = extras.settings.tournamentFormat === "shotout";
    const deck = screenDraw ? mysteryScreenSchema.safeParse(extras.settings.mysteryScreen).data : null;
    if (screenDraw && !deck) {
      return NextResponse.json({ error: "Проверьте призы Mystery Bounty в админке" }, { status: 409 });
    }
    const { data: rpcResult, error: rpcError } = deck
      ? await auth.supabase.rpc("record_screen_elimination", {
          tid: t.id,
          victim: eliminated_id,
          winners: sanitizedKillers.map(({ id }) => ({ id })),
          bb: mysteryBigBlind,
          deck: deck.prizes,
          session_start: extras.settings.sheetsSessionStartedAt,
          request_id: clientRequestId || null,
          admin_id: auth.userId,
          reentry: usesReentry,
          doubled: reentryDouble,
        })
      : await auth.supabase.rpc(shotout ? "record_shotout_elimination" : "record_player_elimination", {
          p_tournament_id: t.id,
          p_eliminated_id: eliminated_id,
          p_killers: manualAwards,
          p_bounty_chip_award: bountyChipAward,
          p_mystery_points: recordedMysteryPoints,
          p_uses_reentry: usesReentry,
          p_is_bounty: isBounty,
          p_reentry_double: reentryDouble,
          p_progressive: isProgressiveBounty,
        });

    if (rpcError?.code === "PT409") return NextResponse.json({ error: rpcError.message }, { status: 409 });
    if (rpcError) throw rpcError;

    if (rpcResult?.duplicate) return NextResponse.json(rpcResult);
    // The electronic draw already wrote the log and credited the players under one lock.
    const screenRecord = screenDraw ? rpcResult.elimination : null;
    const killersWithBountyChips: KillerAward[] = screenDraw ? screenRecord.killers : manualAwards;
    const { players: updatedPlayers, finishPlace, tournamentFinished } = rpcResult as {
      players: TournamentPlayer[];
      finishPlace: number | null;
      tournamentFinished: boolean;
    };
    let finishWarning: string | undefined;
    if (tournamentFinished && selectedGame(auth.supabase)) {
      try {
        await finishLinkedGame(auth.supabase, t.id, t.public_token);
      } catch {
        // The knockout already happened. Keep its log, and leave the roster for retry.
        finishWarning = "Вылет записан. " + finishRetry;
      }
    } else if (tournamentFinished) {
      await auth.supabase.from("timer_state").update({
        status: "finished",
        current_level_index: 0,
        finished_at: new Date().toISOString(),
        paused_remaining_seconds: null,
      }).eq("tournament_id", t.id);
      // Count per-player achievement stats BEFORE clearing the roster: the finish
      // patch resets players to [], and accumulate_client_bot_stats reads the final
      // standings that record_player_elimination just persisted.
      const { error: statsError } = await auth.supabase.rpc("accumulate_client_bot_stats", {
        p_tournament_id: t.id,
      });
      if (statsError) {
        console.error("Failed to accumulate client bot stats", statsError);
      }

      // Same reason as the stats above: the finishing table has to be stored before the
      // roster is wiped, otherwise the evening leaves no history behind.
      try {
        await saveTournamentResults({
          extras,
          players: updatedPlayers,
          supabase: auth.supabase,
          tournamentId: t.id,
        });
      } catch (resultsError) {
        console.error("Failed to store tournament results", resultsError);
      }

      // The unpaid bills become debts here too: the last knockout is the other way an
      // evening closes.
      await recordFinishedEveningDebts(
        auth.supabase,
        { players: updatedPlayers, settings: extras.settings },
        t.id,
      );

      // Same recount as the timer's finish: the knockout that ends the game is the other
      // way an evening closes. After the response, failures swallowed.
      after(async () => {
        try {
          await syncAttendanceSheet(auth.supabase);
          // Rebuilt with attendance: both tabs describe the club rather than the game,
          // and the finish is the moment the club pays for a write.
          await syncCancellationsSheet(auth.supabase);
        } catch (attendanceError) {
          console.error("Non-critical attendance sheet sync error:", attendanceError);
        }
      });

      // The callback runs after the response, once the last mystery prize has been
      // credited. It grants the winner's pass before refreshing the balance.
      after(() => finalizeTournamentPasses(auth.supabase, updatedPlayers));

      // The roster goes, but the desk keeps a copy of it for the hour it takes the room
      // to settle up.
      await saveTournamentExtras(
        getFinishTournamentExtrasPatch(updatedPlayers, new Date(), extras),
        "/admin/players",
        auth.supabase,
      );
      await broadcastPublicState(t.public_token);
    }

    // Migration 202609040005 taught the database to read each killer's own card. Until
    // it is applied the chips silently stay put, so the admin is told rather than left
    // to notice a stack that never grew.
    const prizeChipsMissing = killersWithBountyChips.some((killer) => {
      if (!killer.prize || killer.bountyChips <= 0) return false;

      const before = Number(extras.players.find((item) => item.id === killer.id)?.stack ?? 0);
      const after = Number(updatedPlayers.find((item) => item.id === killer.id)?.stack ?? 0);

      return Math.abs(after - (before + killer.bountyChips)) > 0.5;
    });

    // The database already credited screen passes. Physical cards are settled here.
    const mysteryPasses: MysteryPassResult[] = [];
    for (const killer of killersWithBountyChips) {
      // A Joker can turn up two passes, and both are the killer's — each is credited on
      // its own.
      const passes = killer.prize ? countMysteryPrizePasses(killer.prize) : 0;
      let credited = false;
      if (killer.screenCard?.kind === "pass") {
        const count = killer.screenCard.amount;
        credited = Boolean(killer.screenCard.passAccountId);
        const seat = extras.players.find(player => player.id === killer.id);
        const saved = !credited && !!seat && !seat.accountId && !seat.telegramId;
        mysteryPasses.push({ granted: credited, saved, nickname: killer.name, count });
        after(async () => {
          try {
            await appendFreeEntryGrant({ count, nickname: killer.name, source: "mystery" });
          } catch (error) {
            console.error("Failed to log Mystery Bounty passes", error);
          }
        });
      }
      for (let pass = 0; pass < passes; pass += 1) {
        const result = await grantMysteryBountyPass(auth.supabase, killer, extras.players);
        if (killer.guestPassId) result.saved = true;
        mysteryPasses.push(result);
        credited ||= result.granted;
      }

      // One question however many passes came out of the envelope: it names one game.
      if (credited) {
        const seat = updatedPlayers.find((player) => player.id === killer.id);
        after(() =>
          offerPassForNextSignup(auth.supabase, {
            accountId: seat?.accountId ?? null,
            telegramId: seat?.telegramId ?? null,
          }),
        );
      }
    }

    // Insert to bounty_log
    const bountyRecord = screenRecord ?? await insertBountyLogRecord(auth.supabase, {
      tournament_id: t.id,
      eliminated_id,
      eliminated_name: eliminatedPlayer.name,
      finish_place: finishPlace,
      bounty_split: isBounty ? bounty_split || false : false,
      client_request_id: clientRequestId || null,
      killers: killersWithBountyChips,
      mystery_bounty_points: recordedMysteryPoints,
      players_after: updatedPlayers,
      players_before: extras.players,
      recorded_by: auth.userId,
      uses_reentry: usesReentry,
      reentry_double: reentryDouble,
    });

    if (shotout && !extras.shotoutFinalStartedAt && await tryStartShotoutFinal(auth.supabase, { tournamentId: t.id })) {
      await broadcastPublicState(t.public_token);
    }

    // Tell the hall. After the response: the admin at the door is tapping through a
    // queue of players, and the screen's announcement must not make them wait for it.
    after(async () => {
      try {
        const [avatars, { data: event, error: eventError }] = await Promise.all([
          loadPlayerAvatars(auth.supabase),
          eventId && finishPlace && extras.settings.pointsGuarantee
            ? auth.supabase.from("tournament_events").select("late_entry_stage, late_entry_until").eq("id", eventId).maybeSingle()
            : { data: null, error: null },
        ]);
        if (eventError) console.error("Failed to read the points bubble's late registration stage", eventError);
        const pointsBubblePlaces = shotout || eventError ? null : getPointsBubblePlaces({
          blindLevels,
          extras: { players: updatedPlayers, settings: extras.settings },
          finishPlace,
          lateEntryStage: event?.late_entry_stage ?? undefined,
          lateEntryUntil: event?.late_entry_until ?? undefined,
          now,
          registrationStatus: t.registration_status,
          timerState,
        });
        const placePoints = finishPlace && !usesReentry
          ? (shotout
            ? getShotoutScoring(updatedPlayers, extras.settings.pointsGuarantee, extras.settings.tablesCount).pointsByPlace.get(finishPlace)
            : calculateTournamentItp(extras.settings, countItpPlayers(updatedPlayers)).placePoints[finishPlace - 1])
          : undefined;
        const banner = buildKnockoutBanner({
          findAvatar: (player) => avatars.find(player).url,
          killers: killersWithBountyChips.map((killer) => {
            const seated = extras.players.find((item) => item.id === killer.id);
            return { name: killer.name || seated?.name || "", telegramId: seated?.telegramId };
          }),
          place: finishPlace,
          placePoints,
          playerName: eliminatedPlayer.name,
          reentryDouble,
          usesReentry,
        });
        if (screenDraw) {
          banner.mysteryCards = killersWithBountyChips.flatMap(killer => isScreenAward(killer) ? [asReveal(killer)] : []);
        }
        if (pointsBubblePlaces !== null) banner.pointsBubblePlaces = pointsBubblePlaces;

        const { error: bannerError } = await auth.supabase.rpc("push_tournament_knockout", {
          p_tournament_id: t.id,
          p_knockout: banner,
          p_keep: KNOCKOUT_BANNER_HISTORY,
        });

        if (bannerError) throw bannerError;

        // The draw does the same as soon as it is written down: the screens hear about
        // it at once instead of on their next pulse, which can be ten seconds away.
        await broadcastPublicState(t.public_token);
      } catch (bannerError) {
        // The knockout itself is recorded; the hall simply misses one announcement. Most
        // likely cause is migration 202609200002 not being applied yet.
        console.error("Non-critical knockout banner error:", bannerError);
      }
    });

    // And the club's channel, which follows the final table. Same reason to wait for the
    // response; the helper swallows its own failures.
    after(() =>
      announceFinalTableKnockout(auth.supabase, {
        bountyLogId: typeof bountyRecord?.id === "string" ? bountyRecord.id : null,
        place: usesReentry ? null : finishPlace,
        playerName: eliminatedPlayer.name,
        remaining: updatedPlayers
          .filter((player) => player.status === "active")
          .map((player) => player.name),
      }),
    );

    // Sync to Sheets asynchronously in the background
    after(async () => {
      try {
        await syncTournamentToSheets(auth.supabase, t.id);
      } catch (sheetError) {
        console.error("Non-critical Google Sheets sync error:", sheetError);
      }
    });

    return NextResponse.json({
      elimination: bountyRecord,
      finishWarning,
      mysteryPasses,
      prizeWarning: prizeChipsMissing
        ? "Фишки за большой блайнд не начислились — миграция 202609040005 не применена"
        : null,
    });
  } catch (err: unknown) {
    console.error("Error in POST /api/tma/eliminations:", err);
    return NextResponse.json({ error: getErrorMessage(err) }, { status: 500 });
  }
}
