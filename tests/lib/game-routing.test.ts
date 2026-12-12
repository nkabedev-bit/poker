import { afterEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readClientLiveState, clearClientLiveStateCache } from "@/lib/client-tma/live-state";
import { mapEventRow, isUpcomingEvent } from "@/lib/events/types";
import { bindGame } from "@/lib/games/scope";
import { verifyTransfer } from "@/lib/games/transfer";
import { loadTournamentExtras } from "@/lib/tournament-extras";
import type { TournamentExtras } from "@/lib/timer/types";

vi.mock("@/lib/tournament-extras", () => ({ loadTournamentExtras: vi.fn() }));

const a = "22222222-1111-1111-1111-111111111111";
const b = "22222222-1111-1111-1111-111111111112";

afterEach(() => {
  clearClientLiveStateCache();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("keeps the spectator caches separate for two tables and the main tournament", async () => {
  const rpc = vi.fn(async (_name, args) => ({
    data: { eventId: args.p_game, status: args.p_game === b ? "paused" : "running" }, error: null,
  }));
  const db = { rpc } as unknown as SupabaseClient;
  expect((await readClientLiveState(db, { game: a, includeLevels: true }))?.eventId).toBe(a);
  expect((await readClientLiveState(db, { game: b }))?.status).toBe("paused");
  expect((await readClientLiveState(db))?.eventId).toBeNull();
  expect((await readClientLiveState(db, { game: a }))?.status).toBe("running");
  expect(rpc).toHaveBeenCalledTimes(3);
  expect(rpc).toHaveBeenCalledWith("get_game_live_state", { p_game:b, p_include_levels:false });
});

it("does not re-open a manually closed timed poster before its deadline", () => {
  const time = new Date("2026-12-12T16:00:00Z");
  const row = { id:a, starts_at:"2026-12-12T15:00:00Z", late_entry_until:"2026-12-12T17:00:00Z",
    game_template_id: b };
  expect(isUpcomingEvent(mapEventRow(row), time)).toBe(true);
  expect(isUpcomingEvent(mapEventRow({ ...row, late_entry_finished_at:time.toISOString() }), time)).toBe(false);
});

it("validates the original elimination, the account and the destination before a transfer", async () => {
  vi.stubEnv("TOURNAMENT_GAMES", "1");
  const db = bindGame({} as SupabaseClient, b);
  const body = { sourceGame:a, sourcePlayer:"p", name:"Guest" };
  const player = { id:"p", status:"active", accountId:"acct", name:"Guest" };
  vi.mocked(loadTournamentExtras).mockResolvedValue({ players: [player] } as unknown as TournamentExtras);
  expect(await verifyTransfer(db, body, "acct")).toBe(false);
  player.status = "eliminated";
  expect(await verifyTransfer(db, { ...body, sourceGame:b }, "acct")).toBe(false);
  expect(await verifyTransfer(db, body, "somebody-else")).toBe(false);
  expect(await verifyTransfer(db, body, "acct")).toBe(true);
  expect(loadTournamentExtras).toHaveBeenCalledWith(a, db);
});
