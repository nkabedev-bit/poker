import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { countGamesByNickname } from "@/lib/players/games-played";

function mockSupabase(rows: Array<{ player_key: string; started_at: string }>) {
  return {
    from(table: string) {
      expect(table).toBe("tournament_results");
      let keys: string[] = [];
      const query = {
        in(column: string, values: string[]) {
          expect(column).toBe("player_key");
          keys = values;
          return query;
        },
        order() {
          return query;
        },
        async range(from: number, to: number) {
          const matching = rows.filter((row) => keys.includes(row.player_key));
          return { data: matching.slice(from, to + 1), error: null };
        },
        select(columns: string) {
          expect(columns).toBe("player_key, started_at");
          return query;
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
}

describe("countGamesByNickname", () => {
  it("counts two different tournaments on the same evening as two games", async () => {
    const supabase = mockSupabase([
      { player_key: "pinkgoose", started_at: "2026-12-04T16:04:43.359+00:00" },
      { player_key: "pinkgoose", started_at: "2026-12-27T15:09:41.525+00:00" },
      { player_key: "pinkgoose", started_at: "2026-12-27T15:10:17.069+00:00" },
    ]);

    const counts = await countGamesByNickname(supabase, ["PinkGoose"]);

    expect(counts.get("pinkgoose")).toBe(3);
  });

  it("still collapses duplicate rows of the exact same tournament start", async () => {
    const supabase = mockSupabase([
      { player_key: "karel", started_at: "2026-09-17T12:00:00.000Z" },
      { player_key: "karel", started_at: "2026-09-17T12:00:00+00:00" },
    ]);

    const counts = await countGamesByNickname(supabase, ["Karel", "karel"]);

    expect(counts.get("karel")).toBe(1);
  });
});
