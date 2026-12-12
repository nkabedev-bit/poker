import type { SupabaseClient } from "@supabase/supabase-js";
export const gamesEnabled = () => process.env.TOURNAMENT_GAMES === "1";

// Every server request constructs its own Supabase client. Never put a selection
// on a user, a shared cookie or a global "current tournament" record.
const selection = new WeakMap<SupabaseClient, string>();
export const GAME_HEADER = "x-poker-game";
export const isGameId = (id: string) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id);

export function bindGame(db: SupabaseClient, game: string | null) {
  if (!game) return db;
  if (!gamesEnabled() || !isGameId(game)) throw Error("Недоступная игра");
  if (selection.has(db) && selection.get(db) !== game) throw Error("Игра изменилась");
  selection.set(db, game);
  return db;
}
export function selectedGame(db: SupabaseClient) {
  return selection.get(db);
}

type GameRow = {
  id: string; public_token: string; logo_url: string | null; name: string;
  starting_stack: number; registration_minutes: number; registration_status: "open" | "closed";
};
export function gameQuery(db: SupabaseClient, columns: string, club = false) {
  const q = db.from("tournaments").select<string, GameRow>(columns);
  // Before the migrations there is one row. Asking for two makes single() fail
  // closed if an operator disables the feature after creating separate games.
  if (!gamesEnabled()) return q.limit(2);
  const id = !club && selectedGame(db);
  return id ? q.eq("poster_id", id) : q.is("poster_id", null);
}

export function adminGameState(db: SupabaseClient) {
  const game = selectedGame(db);
  return game ? db.rpc("get_game_state", { p_game: game }) : db.rpc("get_admin_state");
}
