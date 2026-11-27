import "server-only";

import { hasPublicEnv } from "@/lib/env";
import { buildNicknameKey } from "@/lib/players/nickname-key";
import { loadPlayerAvatars } from "@/lib/players/avatars";
import { loadFavoriteHands } from "@/lib/players/favorite-hand";
import { computeSeasonStandings, getOpenRegularSeason, listSeasons, readSeasonSnapshot } from "@/lib/seasons/store";
import type { SeasonStanding } from "@/lib/seasons/season";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { FinalistFaces } from "@/lib/event-screen/final-view";
import { playerKey } from "@/lib/final-board/setup-text";

/**
 * The finalists as the club knows them: their photo, favourite hand and season place.
 *
 * The season table reads thousands of results, so the faces are worked out once every
 * few minutes and kept, and the screen asks for them apart from its three-second beat.
 * Everything here is decoration: whatever fails, the board still shows every name.
 */

const FACES_TTL_MS = 5 * 60_000;

type Cached = { at: number; faces: FinalistFaces; key: string };
const cache = globalThis as typeof globalThis & { __finalistFaces?: Cached };

/** The open regular season, or the one that closed last when none is open. */
async function readStandings(): Promise<SeasonStanding[]> {
  const supabase = createSupabaseAdminClient();
  const open = await getOpenRegularSeason(supabase);
  if (open) return computeSeasonStandings(supabase, open);

  const closed = (await listSeasons(supabase)).find(
    (season) => !season.parallel && season.status === "closed",
  );
  return closed ? readSeasonSnapshot(supabase, closed.id) : [];
}

async function buildFaces(names: readonly string[]): Promise<FinalistFaces> {
  const supabase = createSupabaseAdminClient();
  const [standings, avatars, hands] = await Promise.all([
    readStandings().catch((error) => {
      console.error("Finalists: season table unavailable", error);
      return [] as SeasonStanding[];
    }),
    loadPlayerAvatars(supabase),
    loadFavoriteHands(supabase),
  ]);

  const standingByNickname = new Map(
    standings.map((standing) => [buildNicknameKey(standing.playerName), standing]),
  );

  const faces: FinalistFaces = {};
  for (const name of names) {
    const standing = standingByNickname.get(buildNicknameKey(name)) ?? null;
    const player = { name, telegramId: standing?.telegramId ?? null };
    const avatar = avatars.find(player);

    faces[playerKey(name)] = {
      avatarUrl: avatar.url ?? avatar.thumbUrl,
      hand: hands.find(player),
      seasonPlace: standing?.place ?? null,
      seasonPoints: standing?.points ?? null,
    };
  }

  return faces;
}

export async function loadFinalistFaces(names: readonly string[]): Promise<FinalistFaces> {
  if (!hasPublicEnv() || names.length === 0) return {};

  const key = names.map(playerKey).join("|");
  const cached = cache.__finalistFaces;
  if (cached && cached.key === key && Date.now() - cached.at < FACES_TTL_MS) return cached.faces;

  const faces = await buildFaces(names);
  cache.__finalistFaces = { at: Date.now(), faces, key };
  return faces;
}
