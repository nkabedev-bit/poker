import { gameQuery } from "@/lib/games/scope";
import "server-only";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasPublicEnv } from "@/lib/env";
import { broadcastPublicState } from "@/lib/realtime/broadcast";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  defaultTournamentExtras,
  mergeTournamentExtras,
  type TournamentExtrasPatch,
} from "@/lib/tournament-extras-shared";
import type { TournamentExtras } from "@/lib/timer/types";

export {
  defaultTournamentExtras,
  mergeTournamentExtras,
  type TournamentExtrasPatch,
} from "@/lib/tournament-extras-shared";

export async function loadTournamentExtras(
  tournamentId?: string,
  supabaseClient?: SupabaseClient,
): Promise<TournamentExtras> {
  if (!hasPublicEnv() || !tournamentId) {
    return defaultTournamentExtras;
  }

  const supabase = supabaseClient ?? (await createSupabaseServerClient());
  const { data, error } = await supabase
    .from("tournament_extras")
    .select("data")
    .eq("tournament_id", tournamentId)
    .maybeSingle();

  if (error) throw error;
  return mergeTournamentExtras(data?.data);
}

export async function saveTournamentExtras(
  patch: TournamentExtrasPatch,
  redirectTo: string,
  supabaseClient?: SupabaseClient,
) {
  if (!hasPublicEnv()) {
    revalidatePath("/admin");
    revalidatePath("/screen/demo");
    return;
  }

  const supabase = supabaseClient ?? (await createSupabaseServerClient());
  const { data: tournament } = await gameQuery(supabase, "id, public_token", !!patch.eventTemplates)
    .single();

  if (!tournament) return;

  if (process.env.TOURNAMENT_GAMES === "1") {
    const { error } = await supabase.rpc("patch_game_data", { p_game: tournament.id, p_patch: patch });
    if (error) throw error;
    await broadcastPublicState(tournament.public_token);
    revalidatePath(redirectTo);
    return;
  }
  const current = await loadTournamentExtras(tournament.id as string, supabase);
  const next = mergeTournamentExtras({
    ...current,
    ...patch,
    clientBot: { ...current.clientBot, ...patch.clientBot },
    settings: { ...current.settings, ...patch.settings },
    pts: { ...current.pts, ...patch.pts },
  });

  await supabase.from("tournament_extras").upsert({
    tournament_id: tournament.id,
    data: next,
  });

  await broadcastPublicState(tournament.public_token as string);
  revalidatePath(redirectTo);
  // A dynamic route needs the "page" type; without it Next logs a warning and revalidates
  // nothing, so the public screen kept serving a stale cache.
  revalidatePath("/screen/[token]", "page");
}
