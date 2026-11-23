import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { findOwnStanding } from "@/lib/events/signup-gates";
import { arrangeSeasonsForRating } from "@/lib/seasons/season";
import { computeSeasonStandings, listSeasons, readSeasonSnapshot } from "@/lib/seasons/store";

/**
 * The player's place in the season's rating when it is one of the first `top`, or null.
 *
 * Read at the moment it is asked, from the table the rating screen opens on: the regular
 * season, live while it runs and frozen once it is closed — so a satellite set up between
 * the last game and the final still goes by the table the club announced.
 */
export async function readSeasonTopPlace(
  supabase: SupabaseClient,
  { nickname, telegramId, top }: { nickname: string | null; telegramId: number | null; top: number },
): Promise<number | null> {
  const season = arrangeSeasonsForRating(await listSeasons(supabase))[0];
  if (!season || season.parallel) return null;

  const standings =
    season.status === "closed"
      ? await readSeasonSnapshot(supabase, season.id)
      : await computeSeasonStandings(supabase, season);

  const own = findOwnStanding(standings, { nickname, telegramId });
  return own && own.place <= top ? own.place : null;
}
