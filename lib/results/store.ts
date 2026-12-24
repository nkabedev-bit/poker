import { dispatchDecemberInvitations, isDecemberSaturday } from "@/lib/events/december-final";
import { after } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { dispatchMoscowInvitations, MOSCOW_QUALIFIER_SOURCE } from "@/lib/events/moscow-final";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildTournamentResultRows } from "@/lib/results/tournament-results";
import { getTournamentPtsSettings } from "@/lib/pts-rating";
import { getOpenRegularSeason } from "@/lib/seasons/store";
import type { TournamentExtras, TournamentPlayer } from "@/lib/timer/types";
import { resolveMedalKey } from "@/lib/client/medals";
import { saveTournamentFinances } from "@/lib/finance/finances-store";
import { getFinalTableSize } from "@/lib/tables/seating";

/**
 * Resolves what the game was called. A published poster for the same day gives the
 * name players saw when they signed up ("ONE SHOT KNOCKOUT"); without one the
 * tournament's own name has to do.
 */
async function resolveGameTitle(
  supabase: SupabaseClient,
  startedAt: Date,
  fallbackTitle: string,
  tournamentId: string,
) {
  if (process.env.TOURNAMENT_GAMES === "1") {
    const { data: timer, error } = await supabase.from("timer_state").select("event_id")
      .eq("tournament_id", tournamentId).single();
    if (error) throw error;
    if (!timer.event_id) return { eventId: null, title: fallbackTitle };
    const poster = await supabase.from("tournament_events").select("id, title").eq("id", timer.event_id).single();
    if (poster.error) throw poster.error;
    return { eventId: poster.data.id as string, title: poster.data.title as string };
  }
  const dayStart = new Date(startedAt);
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

  const { data } = await supabase
    .from("tournament_events")
    .select("id, title")
    .eq("is_published", true)
    .gte("starts_at", dayStart.toISOString())
    .lt("starts_at", dayEnd.toISOString())
    .order("starts_at")
    .limit(1)
    .maybeSingle();

  const event = data as { id: string; title: string } | null;

  return { eventId: event?.id ?? null, title: event?.title || fallbackTitle };
}

async function readChipLeadStreaks(supabase: SupabaseClient, tournamentId: string, startedAt: string) {
  const { data: breaks, error } = await supabase
    .from("tournament_break_chip_counts")
    .select("break_number, leader_ids")
    .eq("tournament_id", tournamentId)
    .eq("started_at", startedAt)
    .order("break_number");

  if (error || !breaks) {
    if (error && error.code !== "PGRST205" && error.code !== "42P01") {
      console.warn("Failed to read break chip leaders", error);
    }
    return null;
  }

  const streaks = new Map<string, { lastBreak: number; run: number; best: number }>();
  for (const { break_number, leader_ids } of breaks as { break_number: number; leader_ids: string[] }[]) {
    for (const id of leader_ids) {
      const previous = streaks.get(id);
      const run = previous && previous.lastBreak === break_number - 1 ? previous.run + 1 : 1;
      streaks.set(id, { lastBreak: break_number, run, best: Math.max(previous?.best ?? 0, run) });
    }
  }
  return streaks;
}

/**
 * Stores the finishing table of a tournament. Called at the moment the game ends and
 * before the roster is wiped, so the evening survives as history.
 *
 * Writing the same game twice is harmless: the rows are keyed by start time and player.
 */
export async function saveTournamentResults({
  extras,
  includeUnranked,
  players,
  supabase,
  tournamentId,
}: {
  extras: TournamentExtras;
  includeUnranked?: boolean;
  players: TournamentPlayer[];
  supabase: SupabaseClient;
  tournamentId: string;
}) {
  const rows = buildTournamentResultRows(players, getTournamentPtsSettings(extras), { includeUnranked });

  if (rows.length === 0) return { saved: 0 };

  // The session start is what tells two games on the same date apart.
  const startedAt = new Date(extras.settings.sheetsSessionStartedAt ?? Date.now());
  const { data: tournament } = await supabase
    .from("tournaments")
    .select("name")
    .eq("id", tournamentId)
    .maybeSingle();

  const chipLeadStreaks = extras.settings.sheetsSessionStartedAt
    ? await readChipLeadStreaks(supabase, tournamentId, startedAt.toISOString())
    : null;
  const playersByResultName = new Map(players.map((player) => [player.name || "Без имени", player]));

  // Games belong to the season that was collecting them, not to whatever period a date
  // could be read as later. With no season open the game is stored outside the rating.
  // A parallel season (the APC cup qualifier) is not stamped: it finds the game by date.
  const season = await getOpenRegularSeason(supabase);

  const { eventId, title } = await resolveGameTitle(
    supabase,
    startedAt,
    (tournament as { name?: string } | null)?.name || "Турнир",
    tournamentId,
  );

  // Which of the club's tournaments this was, written on every row of it: a first place
  // here is the medal, and deleting the game takes the medal with it.
  const medalKey = resolveMedalKey(extras.settings);

  // Several columns arrived after the table did, and the club applies its migrations by
  // hand: the write leaves out whichever one the database says it does not have and
  // tries again, so a finished game is never lost to a migration nobody has run yet —
  // nor its medal and re-entries to the newest one.
  const baseRows = rows.map((row) => ({
    counts_for_rating: !extras.settings.funGame,
    event_id: eventId,
    knockouts: row.knockouts,
    place: row.place,
    played_on: startedAt.toISOString().slice(0, 10),
    season_id: season?.id ?? null,
    player_name: row.playerName,
    points: row.points,
    source: "app",
    started_at: startedAt.toISOString(),
    telegram_id: row.telegramId,
    title,
    tournament_id: tournamentId,
  }));
  const finalTableSize = extras.settings.tournamentFormat === "shotout"
    ? extras.settings.tablesCount
    : getFinalTableSize(extras.settings.maxPlayersPerTable);
  const optionalColumns = {
    // How deep a finish made the final table that evening: 9 at 9 max, 10 at 10 max.
    final_table_size: () => finalTableSize,
    medal_key: () => medalKey,
    // Null would say "nobody knows"; the roster knows, so zero is written as zero.
    rebuys: (index: number) => rows[index].rebuys,
    seat_order: (index: number) => rows[index].seatOrder,
    chip_lead_break_streak: (index: number) =>
      chipLeadStreaks?.get(playersByResultName.get(rows[index].playerName)?.id ?? "")?.best ?? 0,
    battle_pass_account_id: (index: number) => playersByResultName.get(rows[index].playerName)?.accountId ?? null,
    battle_pass_early: (index: number) => (playersByResultName.get(rows[index].playerName)?.earlySeatingBonusChips ?? 0) > 0,
  };

  const availableColumns = Object.keys(optionalColumns) as Array<keyof typeof optionalColumns>;
  let columns = chipLeadStreaks
    ? availableColumns
    : availableColumns.filter((column) => column !== "chip_lead_break_streak");
  for (;;) {
    const { error } = await supabase.from("tournament_results").upsert(
      baseRows.map((row, index) => ({
        ...row,
        ...Object.fromEntries(columns.map((column) => [column, optionalColumns[column](index)])),
      })),
      { onConflict: "started_at,player_name" },
    );
    if (!error) {
      if (!extras.settings.funGame && isDecemberSaturday(startedAt)) {
        after(() => dispatchDecemberInvitations(createSupabaseAdminClient()));
      }
      if (eventId === MOSCOW_QUALIFIER_SOURCE) {
        after(async () => {
          try {
            await dispatchMoscowInvitations(createSupabaseAdminClient());
          } catch (error) {
            console.error("Could not dispatch the Moscow final invitations", error);
          }
        });
      }
      try {
        const financeClient = process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
          ? createSupabaseAdminClient()
          : supabase;
        await saveTournamentFinances({
          eventId,
          extras,
          players,
          startedAt,
          supabase: financeClient,
          title,
          tournamentId,
        });
      } catch (financeError) {
        if (eventId === tournamentId) throw financeError;
        console.error("Failed to save tournament finances snapshot", financeError);
      }
      return { saved: rows.length };
    }

    const missing = columns.find((column) => String(error.message ?? "").includes(column));
    if (!missing) throw error;

    console.warn(`tournament_results.${missing} is missing; storing results without it`, error);
    columns = columns.filter((column) => column !== missing);
  }
}
