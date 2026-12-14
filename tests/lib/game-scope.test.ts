import { afterEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bindGame, gameQuery, selectedGame } from "@/lib/games/scope";
import { getEliminationSheetName } from "@/lib/google-sheets";

const a = "22222222-1111-1111-1111-111111111111";
const b = "22222222-1111-1111-1111-111111111112";
function client() {
  const q = { eq: vi.fn(), is: vi.fn(), limit: vi.fn() };
  const db = { from: () => ({ select: () => q }) } as unknown as SupabaseClient;
  return { db, q };
}
afterEach(() => vi.unstubAllEnvs());

it("scopes two desks independently and rejects a stale or malformed selection", () => {
  vi.stubEnv("TOURNAMENT_GAMES", "1");
  const one = client(), two = client(), club = client();
  bindGame(one.db, a);
  bindGame(two.db, b);
  gameQuery(one.db, "id");
  gameQuery(two.db, "id");
  gameQuery(club.db, "id");
  expect(one.q.eq).toHaveBeenCalledWith("poster_id", a);
  expect(two.q.eq).toHaveBeenCalledWith("poster_id", b);
  expect(club.q.is).toHaveBeenCalledWith("poster_id", null);
  expect(() => bindGame(one.db, b)).toThrow();
  expect(() => bindGame(club.db, "wrong")).toThrow();
  expect(selectedGame(one.db)).toBe(a);
});
it("does not accept an extra game on an unmigrated server", () => {
  vi.stubEnv("TOURNAMENT_GAMES", "");
  expect(() => bindGame(client().db, a)).toThrow();
});
it("uses separate tabs on the same date even when the start time is identical", () => {
  const time = "2026-12-19T15:00:00Z";
  expect(getEliminationSheetName(time)).toBe("19/12");
  expect(getEliminationSheetName(time, a)).not.toBe(getEliminationSheetName(time, b));
});
