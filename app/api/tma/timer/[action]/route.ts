import { scheduleStartAttendance } from "@/lib/events/start-attendance";
import { gameQuery, selectedGame } from "@/lib/games/scope";
import { finishLinkedGame, finishRetry } from "@/lib/games/finish";
import { after, NextResponse } from "next/server";
import { finalizeTournamentPasses } from "@/lib/free-entries/winner-pass";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { broadcastPublicState } from "@/lib/realtime/broadcast";
import { getEffectiveTimerState, getLevelDuration, isTournamentUnderway } from "@/lib/timer/calculate";
import { getFinishTournamentExtrasPatch } from "@/lib/timer/lifecycle";
import { recordFinishedEveningDebts } from "@/lib/debts/store";
import { saveTournamentResults } from "@/lib/results/store";
import { syncAttendanceSheet, syncCancellationsSheet } from "@/lib/google-sheets";
import {
  loadCurrentTournamentContext,
  saveTournamentExtrasFromContext,
} from "@/lib/client-bot/server";
import { readTableFormats } from "@/lib/tables/seating";
import { describeTableBreakRefusal, planTableBreak } from "@/lib/tables/table-break";
import type { SupabaseClient } from "@supabase/supabase-js";
import { TimerState, BlindLevel, type TableMerge } from "@/lib/timer/types";

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown error";
}

/**
 * The table the desk asked to break, if it named one. Older screens send no body at
 * all, and that is the plain pause they always asked for.
 */
async function readBreakTable(request: Request): Promise<number | null | "invalid"> {
  const body = await request.json().catch(() => null);
  const table = (body as { table?: unknown } | null)?.table;
  if (table === undefined || table === null) return null;

  return Number.isInteger(table) && Number(table) > 0 ? Number(table) : "invalid";
}

/**
 * Sends everybody at a table to the others and puts the list up on the screens, in one
 * locked write: either the whole table moves or nobody does. Returns the answer for the
 * desk when it cannot be done, and null once it is.
 */
async function breakTableUp(
  supabase: SupabaseClient,
  tournamentId: string,
  table: number,
  now: Date,
): Promise<Response | null> {
  const context = await loadCurrentTournamentContext(supabase);
  if (!context) return NextResponse.json({ error: "No tournament" }, { status: 404 });

  const { settings } = context.extras;
  if (settings.tournamentFormat === "shotout") {
    return NextResponse.json({ error: "В Shotout админ может пересадить игрока вручную. Столы играют до своего победителя." }, { status: 409 });
  }
  const tablesCount = Math.max(1, Number(settings.tablesCount ?? 1));
  const plan = planTableBreak({
    formats: readTableFormats(settings.maxPlayersPerTable, context.extras.tableFormats, tablesCount),
    players: context.extras.players,
    table,
    tablesCount,
  });

  if (!plan.ok) {
    return NextResponse.json({ error: describeTableBreakRefusal(plan, table) }, { status: 409 });
  }

  const tableMerge: TableMerge = {
    brokenTable: table,
    moves: plan.moves,
    startedAt: now.toISOString(),
  };
  const { error } = await supabase.rpc("break_tournament_table", {
    p_moves: plan.moves.map((move) => ({ id: move.playerId, seat: move.seat, table: move.table })),
    p_table: table,
    p_table_merge: tableMerge,
    p_tournament_id: tournamentId,
  });
  if (!error) return null;

  const message = String(error.message ?? "");
  const takenBy = message.match(/Seat already taken by (.+)$/)?.[1]?.trim();
  if (takenBy) {
    return NextResponse.json(
      { error: `Место уже занято: ${takenBy}. Рассадка изменилась — попробуйте ещё раз.` },
      { status: 409 },
    );
  }
  // Somebody was knocked out, seated or moved while the plan was being drawn.
  if (/no longer at the table|still at the table|one seat/.test(message)) {
    return NextResponse.json(
      { error: "Рассадка изменилась, пока стол расформировывался. Попробуйте ещё раз." },
      { status: 409 },
    );
  }
  if (error.code === "PGRST202" || message.includes("break_tournament_table")) {
    return NextResponse.json(
      {
        error:
          "Расформирование ещё не включено: нужна миграция 202609270002 в Supabase. " +
          "Пока можно выбрать «Только пауза».",
      },
      { status: 503 },
    );
  }

  throw error;
}

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  const auth = await requireTmaAuth(request, { floorOnly: true });
  if (auth.error) return auth.error;

  const action = (await params).action;

  try {
    const { data: t, error: tournamentError } = await gameQuery(auth.supabase, "id, public_token, registration_minutes")
      .single();

    if (tournamentError && tournamentError.code !== "PGRST116") {
      return NextResponse.json({ error: "Не удалось загрузить турнир" }, { status: 503 });
    }
    if (!t) return NextResponse.json({ error: "No tournament" }, { status: 404 });

    const linked = selectedGame(auth.supabase);
    if (linked && action === "finish") {
      await finishLinkedGame(auth.supabase, t.id, t.public_token);
      return NextResponse.json({ ok: true });
    }
    const updateClock = async (values: Record<string, unknown>) => {
      const result = await auth.supabase.from("timer_state").update(values).eq("tournament_id", t.id);
      if (result?.error) throw result.error;
    };
    const { data: stateData, error: timerError } = await auth.supabase
      .from("timer_state")
      .select("*")
      .eq("tournament_id", t.id)
      .single();

    const { data: levelsData, error: levelsError } = await auth.supabase
      .from("blind_levels")
      .select("*")
      .eq("tournament_id", t.id)
      .order("level_order");

    if (timerError || !stateData || levelsError || !levelsData?.length) {
      return NextResponse.json({ error: "Не удалось прочитать таймер и блайнды. Повторите попытку." }, { status: 503 });
    }
    if (linked && (stateData.status === "finished" || (stateData.status === "not_started" && action !== "start"))) {
      return NextResponse.json({ error: "Проверьте статус игры перед изменением таймера" }, { status: 409 });
    }
    const timerState: TimerState = {
      status: stateData.status,
      currentLevelIndex: stateData.current_level_index,
      levelStartedAt: stateData.level_started_at,
      pausedRemainingSeconds: stateData.paused_remaining_seconds,
      registrationClosesAt: stateData.registration_closes_at,
      finishedAt: stateData.finished_at,
    };

    const blindLevels: BlindLevel[] = (levelsData || []).map((row) => ({
      id: row.id,
      levelOrder: row.level_order,
      smallBlind: row.small_blind,
      bigBlind: row.big_blind,
      ante: row.ante,
      reentryCloses: Boolean(row.reentry_closes),
      durationSeconds: row.duration_seconds,
      isBreak: row.is_break,
      breakDurationSeconds: row.break_duration_seconds,
    }));

    const now = new Date();

    /**
     * Starts the clock again where it was stopped. The level is backdated by the part of
     * it already played, so the remaining time carries over untouched.
     */
    const resumeFromPause = async () => {
      const duration = getLevelDuration(blindLevels[timerState.currentLevelIndex] ?? null);
      const remaining = timerState.pausedRemainingSeconds ?? duration;
      const startedAt = new Date(now.getTime() - (duration - remaining) * 1000);

      await updateClock({
        status: "running",
        level_started_at: startedAt.toISOString(),
        paused_remaining_seconds: null,
      });
    };

    /**
     * Takes the announcement off the screens. Called from every action that sets the
     * clock going again: whatever gets the room playing ends the reseating, so the hall
     * is never told to move while the blinds run.
     */
    const clearTableMergeIfSet = async () => {
      const context = await loadCurrentTournamentContext(auth.supabase);
      if (!context?.extras.tableMerge) return;

      await saveTournamentExtrasFromContext(auth.supabase, context, { tableMerge: null });
    };

    if (action === "start") {
      if (timerState.status === "paused") {
        await resumeFromPause();
        await clearTableMergeIfSet();
      } else {
        const registrationClosesAt = t.registration_minutes > 0
          ? new Date(now.getTime() + t.registration_minutes * 60_000)
          : null;

        await updateClock({
          status: "running",
          current_level_index: 0,
          level_started_at: now.toISOString(),
          paused_remaining_seconds: null,
          registration_closes_at: registrationClosesAt?.toISOString() ?? null,
          finished_at: null,
        });

        scheduleStartAttendance(t.id);
        const context = await loadCurrentTournamentContext(auth.supabase);
        if (context) {
          await saveTournamentExtrasFromContext(
            auth.supabase,
            context,
            {
              chipCount: null,
              settings: { sheetsSessionStartedAt: now.toISOString(), statsCountedAt: null },
              tableMerge: null,
            },
          );
        }
      }
    } else if (action === "pause" || action === "table-merge") {
      // A table the desk named is reseated before the clock stops: a room without the
      // chairs for it is refused while the game still runs as it was.
      const breakTable = action === "table-merge" ? await readBreakTable(request) : null;
      if (breakTable === "invalid") {
        return NextResponse.json({ error: "Выберите стол" }, { status: 400 });
      }
      if (breakTable !== null) {
        const refusal = await breakTableUp(auth.supabase, t.id, breakTable, now);
        if (refusal) return refusal;
      }

      const { remainingSeconds, currentLevelIndex } = getEffectiveTimerState(timerState, blindLevels, now);
      await updateClock({
        status: "paused",
        current_level_index: currentLevelIndex,
        paused_remaining_seconds: remainingSeconds,
      });

      // Breaking a table up takes as long as it takes: the clock waits for the room. A
      // broken table already put its announcement up, list and all.
      if (action === "table-merge" && breakTable === null) {
        const context = await loadCurrentTournamentContext(auth.supabase);
        if (context) {
          await saveTournamentExtrasFromContext(
            auth.supabase,
            context,
            { tableMerge: { startedAt: now.toISOString() } },
          );
        }
      }
    } else if (action === "table-merge-end") {
      await clearTableMergeIfSet();

      // Only pick the clock back up if this pause is still the one the merge called.
      // Somebody may have started it again from the control screen in the meantime.
      if (timerState.status === "paused") await resumeFromPause();
    } else if (action === "next") {
      const { currentLevelIndex } = getEffectiveTimerState(timerState, blindLevels, now);
      const nextIndex = Math.min(currentLevelIndex + 1, Math.max(0, blindLevels.length - 1));
      await updateClock({
        status: "running",
        current_level_index: nextIndex,
        level_started_at: now.toISOString(),
        paused_remaining_seconds: null,
      });
      await clearTableMergeIfSet();
    } else if (action === "previous") {
      const { currentLevelIndex } = getEffectiveTimerState(timerState, blindLevels, now);
      const previousIndex = Math.max(0, currentLevelIndex - 1);
      await updateClock({
        status: "running",
        current_level_index: previousIndex,
        level_started_at: now.toISOString(),
        paused_remaining_seconds: null,
      });
      await clearTableMergeIfSet();
    } else if (action === "finish") {
      const resultContext = await loadCurrentTournamentContext(auth.supabase);
      if (resultContext) {
        await saveTournamentResults({
          extras: resultContext.extras,
          includeUnranked: isTournamentUnderway(timerState.status),
          players: resultContext.extras.players,
          supabase: auth.supabase,
          tournamentId: t.id,
        });
      }

      await updateClock({
        status: "finished",
        current_level_index: 0,
        finished_at: now.toISOString(),
        paused_remaining_seconds: null,
      });

      // Count achievement stats from the final standings BEFORE the finish patch
      // wipes the roster (getFinishTournamentExtrasPatch resets players to []).
      const { error: statsError } = await auth.supabase.rpc("accumulate_client_bot_stats", {
        p_tournament_id: t.id,
      });
      if (statsError) {
        console.error("Failed to accumulate client bot stats", statsError);
      }

      const context = await loadCurrentTournamentContext(auth.supabase);
      if (context && (stateData.status !== "finished" || context.extras.players.length > 0)) {
        // Whatever the room left unpaid is written down as a debt before the roster goes:
        // the desk's copy lasts an hour, the debt until it is paid.
        await recordFinishedEveningDebts(auth.supabase, context.extras, t.id);

        // First place takes a free pass home, and the club's attendance tab is recounted
        // now the evening is on record. A second press on a finished tournament must not
        // pay the pass twice, and neither may a finish the last knockout already made —
        // that knockout recounted the attendance itself, and /visits rebuilds the tab on
        // demand if this write never lands.
        if (stateData.status !== "finished") {
          const players = context.extras.players;
          after(() => finalizeTournamentPasses(auth.supabase, players));

          // After the response and swallowed on failure: a slow or rate-limited
          // spreadsheet must not hold up — or undo — the finish itself.
          after(async () => {
            try {
              await syncAttendanceSheet(auth.supabase);
              // Rebuilt with attendance: both tabs describe the club rather than the
              // game, and the finish is the moment the club pays for a write.
              await syncCancellationsSheet(auth.supabase);
            } catch (attendanceError) {
              console.error("Non-critical attendance sheet sync error:", attendanceError);
            }
          });
        }

        // The roster goes, but the desk keeps a copy of it: the room settles up after the
        // finish, and without the copy nobody could be found to take the money from.
        await saveTournamentExtrasFromContext(
          auth.supabase,
          context,
          getFinishTournamentExtrasPatch(context.extras.players, now, context.extras),
        );
      }
    } else {
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }

    await broadcastPublicState(t.public_token);
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    const dbError = err as { code?: string; message?: string };
    if (dbError?.code === "PT409" || (action === "start" && dbError?.code === "P0001")) {
      return NextResponse.json({ error: dbError.message }, { status: 409 });
    }
    if (action === "finish") return NextResponse.json({ error: finishRetry }, { status: 503 });
    return NextResponse.json({ error: getErrorMessage(err) }, { status: 500 });
  }
}
