import { levelChoices } from "./poster";
import type { DeskGame } from "./choices";
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GameTemplate } from "./templates";

// Deploy migrations and scoped routes before allowing the first extra row.
export const gamesEnabled = () => process.env.TOURNAMENT_GAMES === "1";

export async function listGameTemplates(db: SupabaseClient): Promise<GameTemplate[]> {
  if (!gamesEnabled()) return [];
  const { data, error } = await db.from("game_templates").select("id, name, config").order("name");
  if (error) throw error;
  return data ?? [];
}

export async function deskGames(db: SupabaseClient): Promise<DeskGame[]> {
  if (!gamesEnabled()) return [];
  const { data, error } = await db.rpc("desk_games");
  if (error) throw error;
  return data ?? [];
}

export async function savedGameLevels(db: SupabaseClient, events: { id: string; gameTemplateId?: string }[]) {
  const ids = events.filter(e => e.gameTemplateId).map(e => e.id);
  if (!gamesEnabled() || !ids.length) return {};
  const output: Record<string, ReturnType<typeof levelChoices>> = {};
  for (let offset = 0; offset < ids.length; offset += 10) {
    const chunk = ids.slice(offset, offset + 10);
    const { data, error } = await db.from("blind_levels").select("*").in("tournament_id", chunk).order("level_order");
    if (error) throw error;
    for (const id of chunk) output[id] = levelChoices(data.filter(l => l.tournament_id === id));
  }
  return output;
}
