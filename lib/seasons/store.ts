import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildSeasonStandings,
  groupSeasonLines,
  mapSeasonRow,
  type Season,
  type SeasonLine,
  type SeasonResultRow,
  type SeasonStanding,
} from "@/lib/seasons/season";
import { readAllPages } from "@/lib/supabase/read-all-pages";
import { buildNicknameKey } from "@/lib/players/nickname-key";

/** A result of a season's game with what the player's list of games shows about it. */
export type SeasonGameRow = SeasonResultRow & {
  place: number | null;
  startedAt: string;
  title: string;
};

// Every column rather than a list of them: `parallel` arrives with migration 202609140001,
// and naming it here would break the rating screen for everyone until that is applied.
const SEASON_COLUMNS = "*";

export async function listSeasons(supabase: SupabaseClient): Promise<Season[]> {
  const { data, error } = await supabase
    .from("seasons")
    .select(SEASON_COLUMNS)
    .order("starts_on", { ascending: false });

  if (error) throw error;

  return (data ?? []).map((row) => mapSeasonRow(row as Record<string, unknown>));
}

/**
 * The regular season collecting tonight's game. A parallel season is open beside it, but
 * it finds its games by date and is never the one a game is stamped with.
 */
export async function getOpenRegularSeason(supabase: SupabaseClient): Promise<Season | null> {
  const { data, error } = await supabase
    .from("seasons")
    .select(SEASON_COLUMNS)
    .eq("status", "open");

  if (error) throw error;

  return (
    (data ?? [])
      .map((row) => mapSeasonRow(row as Record<string, unknown>))
      .find((season) => !season.parallel) ?? null
  );
}

/**
 * The nickname each account goes by today, by Telegram id — what a line in the table is
 * called. A failure costs only the names: the table then stands on the nicknames its
 * games were played under, which is what it always did.
 */
async function readAccountNames(
  supabase: SupabaseClient,
  telegramIds: Array<number | null>,
): Promise<Map<number, string>> {
  const ids = [...new Set(telegramIds.filter((id): id is number => Boolean(id)))];
  if (ids.length === 0) return new Map();

  const { data, error } = await supabase
    .from("client_bot_users")
    .select("telegram_id, display_name")
    .in("telegram_id", ids);

  if (error) {
    console.error("Failed to read the players' current nicknames", error);
    return new Map();
  }

  const names = new Map<number, string>();
  for (const row of (data ?? []) as Array<{ display_name: string | null; telegram_id: number | null }>) {
    const name = row.display_name?.trim();
    if (row.telegram_id && name) names.set(row.telegram_id, name);
  }

  return names;
}

/**
 * The results of a season's games, oldest first. A regular season holds the games stamped
 * with it as they finished; a parallel one holds every rating game played inside its dates.
 */
async function readSeasonGameRows(
  supabase: SupabaseClient,
  season: Season,
): Promise<SeasonGameRow[]> {
  // Read in pages: a season holds thousands of rows, and a single request is cut at a
  // thousand — oldest first, so the newest evenings were the ones silently dropped.
  const data = await readAllPages<unknown>((from, to) => {
    let query = supabase
      .from("tournament_results")
      .select("telegram_id, player_name, points, knockouts, place, started_at, title")
      .eq("counts_for_rating", true)
      // Oldest first: a line without an account name falls back to its latest game's.
      .order("started_at")
      .order("id");

    if (season.parallel) {
      // played_on comes from the moment a game started, so an evening that runs past
      // midnight stays on the day it was played.
      query = query.gte("played_on", season.startsOn);
      if (season.endsOn) query = query.lte("played_on", season.endsOn);
    } else {
      query = query.eq("season_id", season.id);
    }

    return query.range(from, to);
  });

  return data.map((row) => {
    const record = row as {
      knockouts: number | string | null;
      place: number | null;
      player_name: string;
      points: number | string | null;
      started_at: string;
      telegram_id: number | null;
      title: string;
    };

    return {
      knockouts: Number(record.knockouts ?? 0),
      place: record.place,
      playerName: record.player_name,
      points: Number(record.points ?? 0),
      startedAt: record.started_at,
      telegramId: record.telegram_id,
      title: record.title,
    };
  });
}

/** Live standings of a season. */
export async function computeSeasonStandings(
  supabase: SupabaseClient,
  season: Season,
): Promise<SeasonStanding[]> {
  const rows = await readSeasonGameRows(supabase, season);

  const standings = buildSeasonStandings(
    rows,
    season.countedGames,
    await readAccountNames(supabase, rows.map((row) => row.telegramId)),
  );
  if (season.parallel) return standings;

  const { data: bonuses, error } = await supabase
    .from("battle_pass_rewards")
    .select("player_name, telegram_id")
    .eq("season_id", season.id)
    .eq("milestone", 6);
  // The rating also runs while the Battle Pass migration is waiting to be applied.
  if (error?.code === "42P01" || error?.code === "PGRST205") return standings;
  if (error) throw error;
  if (!bonuses?.length) return standings;

  const byTelegram = new Map(standings.map((standing) => [standing.telegramId, standing]));
  const byGuestName = new Map(standings.filter((standing) => !standing.telegramId)
    .map((standing) => [buildNicknameKey(standing.playerName), standing]));
  for (const bonus of bonuses) {
    const telegramId = Number(bonus.telegram_id) || null;
    const nameKey = buildNicknameKey(bonus.player_name);
    const standing = (telegramId ? byTelegram.get(telegramId) : undefined) ?? byGuestName.get(nameKey);
    if (standing) {
      standing.points += 15;
      if (telegramId) {
        byTelegram.set(telegramId, standing);
        byGuestName.delete(nameKey);
        standing.telegramId = telegramId;
      }
    } else {
      const newStanding = {
        games: 0, knockouts: 0, place: 0, playerName: bonus.player_name, points: 15, telegramId,
      };
      standings.push(newStanding);
      if (telegramId) byTelegram.set(telegramId, newStanding);
      else byGuestName.set(nameKey, newStanding);
    }
  }
  standings.sort((a, b) => b.points - a.points || b.knockouts - a.knockouts ||
    a.playerName.localeCompare(b.playerName));
  return standings.map((standing, index) => ({ ...standing, place: index + 1 }));
}

/** The season's lines as the live table groups them, each with the games behind it. */
export async function readSeasonLines(
  supabase: SupabaseClient,
  season: Season,
): Promise<SeasonLine<SeasonGameRow>[]> {
  const rows = await readSeasonGameRows(supabase, season);

  return groupSeasonLines(rows, await readAccountNames(supabase, rows.map((row) => row.telegramId)));
}

/** The frozen table a closed season was left with. */
export async function readSeasonSnapshot(
  supabase: SupabaseClient,
  seasonId: string,
): Promise<SeasonStanding[]> {
  const { data, error } = await supabase
    .from("season_standings")
    .select("place, player_name, telegram_id, points, knockouts, games")
    .eq("season_id", seasonId)
    .order("place");

  if (error) throw error;

  return (data ?? []).map((row) => {
    const record = row as {
      games: number | null;
      knockouts: number | string | null;
      place: number;
      player_name: string;
      points: number | string | null;
      telegram_id: number | null;
    };

    return {
      games: Number(record.games ?? 0),
      knockouts: Number(record.knockouts ?? 0),
      place: record.place,
      playerName: record.player_name,
      points: Number(record.points ?? 0),
      telegramId: record.telegram_id,
    };
  });
}

/**
 * The frozen table holds each name once (season_standings_season_id_player_name_key), so
 * two lines under one nickname cannot be frozen. The message is the admin's to act on.
 */
export class SeasonNameClashError extends Error {
  constructor(names: string[]) {
    super(
      `В таблице сезона несколько игроков под ником ${names.map((name) => `«${name}»`).join(", ")}. ` +
        "Переименуйте одного из них и повторите.",
    );
    this.name = "SeasonNameClashError";
  }
}

function findSharedNames(standings: SeasonStanding[]) {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { playerName } of standings) {
    if (seen.has(playerName)) shared.add(playerName);
    seen.add(playerName);
  }
  return [...shared];
}

/**
 * Freezes a season's table as it stands. Called when a season is closed and again
 * whenever an admin asks for a recount after correcting old games — never on its own,
 * so what the club announced cannot drift.
 */
export async function writeSeasonSnapshot(supabase: SupabaseClient, season: Season) {
  const standings = await computeSeasonStandings(supabase, season);

  // Some seasons exist only as imported totals — the games behind them were never kept.
  // Recomputing those from nothing would wipe the table the club announced, so an empty
  // recount leaves the existing one alone.
  if (standings.length === 0) return { rows: 0, skipped: true as const };

  // Checked before the old table is cleared: a recount that cannot be written must leave
  // the announced one standing rather than an empty season.
  const sharedNames = findSharedNames(standings);
  if (sharedNames.length > 0) throw new SeasonNameClashError(sharedNames);

  const { error: clearError } = await supabase
    .from("season_standings")
    .delete()
    .eq("season_id", season.id);

  if (clearError) throw clearError;

  const { error } = await supabase.from("season_standings").insert(
    standings.map((standing) => ({
      games: standing.games,
      knockouts: standing.knockouts,
      place: standing.place,
      player_name: standing.playerName,
      points: standing.points,
      season_id: season.id,
      telegram_id: standing.telegramId,
    })),
  );

  if (error) throw error;

  return { rows: standings.length, skipped: false as const };
}

/**
 * Closes a season: its table is frozen first, so a season that cannot be frozen stays
 * open. The admin's button, a new regular season taking over and the noon tick after a
 * season's last day all close one this way.
 */
export async function freezeAndCloseSeason(
  supabase: SupabaseClient,
  season: Season,
  endsOn: string,
) {
  await writeSeasonSnapshot(supabase, season);

  const { error } = await supabase
    .from("seasons")
    .update({ closed_at: new Date().toISOString(), ends_on: endsOn, status: "closed" })
    .eq("id", season.id);

  if (error) throw error;
}
