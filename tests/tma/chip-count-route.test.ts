import { beforeEach, describe, expect, it, vi } from "vitest";
import { mergeTournamentExtras } from "@/lib/tournament-extras-shared";
import type { BlindLevel, TournamentPlayer } from "@/lib/timer/types";

const mocks = vi.hoisted(() => ({
  broadcastPublicState: vi.fn(),
  loadTimerContext: vi.fn(),
  loadTournamentExtras: vi.fn(),
  requireTmaAuth: vi.fn(),
}));

vi.mock("@/lib/tma/require-auth", () => ({ requireTmaAuth: mocks.requireTmaAuth }));
vi.mock("@/lib/tma/timer-context", () => ({ loadTimerContext: mocks.loadTimerContext }));
vi.mock("@/lib/tournament-extras", () => ({ loadTournamentExtras: mocks.loadTournamentExtras }));
vi.mock("@/lib/realtime/broadcast", () => ({ broadcastPublicState: mocks.broadcastPublicState }));
vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => Response.json(body, init),
  },
}));

function player(id: string, table: number, seat: number, stack: number): TournamentPlayer {
  return { addons: 0, bountyCount: 0, finishPlace: null, id, name: id, rebuys: 0, seat, stack, status: "active", table };
}

function level(index: number, isBreak: boolean): BlindLevel {
  return {
    ante: null,
    bigBlind: isBreak ? null : 400 * (index + 1),
    breakDurationSeconds: isBreak ? 600 : null,
    durationSeconds: isBreak ? 600 : 1200,
    id: `level-${index}`,
    isBreak,
    levelOrder: index,
    smallBlind: isBreak ? null : 200 * (index + 1),
  } as BlindLevel;
}

const LEVELS = [level(0, false), level(1, true), level(2, false)];

/** The clock standing on the break (or on the first level), paused so time does not move it. */
function timer(onBreak: boolean) {
  return {
    blindLevels: LEVELS,
    timerState: {
      currentLevelIndex: onBreak ? 1 : 0,
      finishedAt: null,
      levelStartedAt: null,
      pausedRemainingSeconds: 300,
      registrationClosesAt: null,
      status: "paused",
    },
  };
}

function database(answer: { error?: unknown } = {}) {
  const tournaments = {
    limit: () => tournaments,
    select: () => tournaments,
    single: async () => ({ data: { id: "tournament-1", public_token: "token", starting_stack: 30000 }, error: null }),
  };
  const rpc = vi.fn(async () => ({ data: null, error: answer.error ?? null }));

  return { rpc, supabase: { from: () => tournaments, rpc } };
}

const ROOM = mergeTournamentExtras({
  players: [player("Ice", 2, 1, 30000), player("Киса", 2, 9, 30000), player("Шерхан", 1, 4, 30000)],
  settings: { maxPlayersPerTable: 9, tablesCount: 2 },
});

async function send(method: "PATCH" | "POST", body: Record<string, unknown>) {
  const route = await import("@/app/api/tma/chip-count/route");
  const request = new Request("http://localhost/api/tma/chip-count", { body: JSON.stringify({ levelIndex: 1, ...body }), method });

  return method === "POST" ? route.POST(request) : route.PATCH(request);
}

describe("saving a table's chip count", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadTournamentExtras.mockResolvedValue(ROOM);
  });

  it("writes the whole table at once and tells the hall's screen", async () => {
    const { rpc, supabase } = database();
    mocks.requireTmaAuth.mockResolvedValue({ adminName: "Саша", supabase });
    mocks.loadTimerContext.mockResolvedValue(timer(true));

    const response = await send("POST", { stacks: { Ice: 102600, Киса: 14300 }, table: 2 });

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("save_table_chip_count", {
      p_counted_by: "Саша",
      p_level_index: 1,
      p_stacks: { Ice: 102600, Киса: 14300 },
      p_table: 2,
      p_tournament_id: "tournament-1",
    });
    expect(mocks.broadcastPublicState).toHaveBeenCalledWith("token");
  });

  it("keeps the web admin's email out of the summary", async () => {
    const { rpc, supabase } = database();
    mocks.requireTmaAuth.mockResolvedValue({ adminName: "Админка · owner@example.com", supabase });
    mocks.loadTimerContext.mockResolvedValue(timer(true));

    await send("POST", { stacks: { Шерхан: 50000 }, table: 1 });

    expect(rpc).toHaveBeenCalledWith("save_table_chip_count", expect.objectContaining({ p_counted_by: "Админка" }));
  });

  it("is refused while the room is playing", async () => {
    const { rpc, supabase } = database();
    mocks.requireTmaAuth.mockResolvedValue({ adminName: "Саша", supabase });
    mocks.loadTimerContext.mockResolvedValue(timer(false));

    const response = await send("POST", { stacks: { Шерхан: 50000 }, table: 1 });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Чип-каунт вносят на перерыве" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses stacks entered for an earlier break", async () => {
    const { rpc, supabase } = database();
    mocks.requireTmaAuth.mockResolvedValue({ adminName: "Саша", supabase });
    mocks.loadTimerContext.mockResolvedValue(timer(true));

    const response = await send("POST", { levelIndex: 0, stacks: { Шерхан: 50000 }, table: 1 });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Перерыв сменился — откройте чип-каунт заново" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("names the player whose stack is missing", async () => {
    const { rpc, supabase } = database();
    mocks.requireTmaAuth.mockResolvedValue({ adminName: "Саша", supabase });
    mocks.loadTimerContext.mockResolvedValue(timer(true));

    const response = await send("POST", { stacks: { Ice: 102600 }, table: 2 });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Внесите стек: Киса" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("says the table changed when the database finds it so", async () => {
    const { supabase } = database({ error: { message: "Table 2 changed" } });
    mocks.requireTmaAuth.mockResolvedValue({ adminName: "Саша", supabase });
    mocks.loadTimerContext.mockResolvedValue(timer(true));

    const response = await send("POST", { stacks: { Ice: 102600, Киса: 14300 }, table: 2 });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Состав стола изменился — откройте стол заново" });
    expect(mocks.broadcastPublicState).not.toHaveBeenCalled();
  });

  it("asks for the migration before it exists", async () => {
    const { supabase } = database({ error: { code: "PGRST202", message: "Could not find the function" } });
    mocks.requireTmaAuth.mockResolvedValue({ adminName: "Саша", supabase });
    mocks.loadTimerContext.mockResolvedValue(timer(true));

    const response = await send("POST", { stacks: { Ice: 102600, Киса: 14300 }, table: 2 });

    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("пока недоступно");
  });
});

describe("taking the chip count off the screen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadTournamentExtras.mockResolvedValue(ROOM);
  });

  it("hides it for the break it is on", async () => {
    const { rpc, supabase } = database();
    mocks.requireTmaAuth.mockResolvedValue({ adminName: "Саша", supabase });
    mocks.loadTimerContext.mockResolvedValue(timer(true));

    const response = await send("PATCH", { hidden: true });

    expect(response.status).toBe(200);
    expect(mocks.requireTmaAuth).toHaveBeenCalledWith(expect.any(Request), { floorOnly: true });
    expect(rpc).toHaveBeenCalledWith("set_chip_count_hidden", {
      p_hidden: true,
      p_level_index: 1,
      p_tournament_id: "tournament-1",
    });
    expect(mocks.broadcastPublicState).toHaveBeenCalledWith("token");
  });

  it("wants a plain yes or no", async () => {
    const { rpc, supabase } = database();
    mocks.requireTmaAuth.mockResolvedValue({ adminName: "Саша", supabase });

    const response = await send("PATCH", { hidden: "да" });

    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});
