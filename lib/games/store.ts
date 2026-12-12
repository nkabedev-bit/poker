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
