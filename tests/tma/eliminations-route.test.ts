import { describe, expect, it, vi, beforeEach } from "vitest";
import { initialScreenDeck } from "@/lib/mystery/screen";
import { getTargetedEliminationRollbackPlayers } from "@/lib/tma/elimination-rollback";
import { buildPtsStandingsRows, getTournamentPtsSettings } from "@/lib/pts-rating";
import { getFinishTournamentExtrasPatch } from "@/lib/timer/lifecycle";
import { buildTournamentResultRows } from "@/lib/results/tournament-results";
import { mergeTournamentExtras } from "@/lib/tournament-extras-shared";
import type { TimerState, TournamentPlayer } from "@/lib/timer/types";

const mocks = vi.hoisted(() => ({
  appendFreeEntryGrant: vi.fn(),
  syncTournamentToSheets: vi.fn(),
  broadcastPublicState: vi.fn(),
  getClientBot: vi.fn(),
  grantWinnerPass: vi.fn(),
  loadTournamentExtras: vi.fn(),
  requireTmaAuth: vi.fn(),
  saveTournamentExtras: vi.fn(),
}));

vi.mock("@/lib/tma/require-auth", () => ({
  requireTmaAuth: mocks.requireTmaAuth,
}));

vi.mock("@/lib/google-sheets", () => ({
  appendFreeEntryGrant: mocks.appendFreeEntryGrant,
  syncTournamentToSheets: mocks.syncTournamentToSheets,
}));

vi.mock("@/lib/free-entries/winner-pass", () => ({
  finalizeTournamentPasses: mocks.grantWinnerPass,
}));

vi.mock("@/lib/realtime/broadcast", () => ({
  broadcastPublicState: mocks.broadcastPublicState,
}));

vi.mock("@/lib/client-bot/broadcast", () => ({
  getClientBot: mocks.getClientBot,
}));

vi.mock("@/lib/tournament-extras", () => ({
  loadTournamentExtras: mocks.loadTournamentExtras,
  saveTournamentExtras: mocks.saveTournamentExtras,
}));

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => Response.json(body, init),
  },
  after: (fn: () => void) => {
    fn();
  },
}));

const timerStateRow = {
  status: "running",
  current_level_index: 0,
  level_started_at: null,
  paused_remaining_seconds: null,
  registration_closes_at: null,
  finished_at: null,
} satisfies Record<string, TimerState[keyof TimerState]>;

type RecordPlayerEliminationArgs = {
  p_bounty_chip_award: number;
  p_eliminated_id: string;
  p_is_bounty: boolean;
  p_killers: Array<{ id: string; name: string; share: number }>;
  p_mystery_points: number;
  p_uses_reentry: boolean;
};

function player(id: string, name: string, overrides: Partial<TournamentPlayer> = {}): TournamentPlayer {
  return {
    id,
    name,
    addons: 0,
    bountyCount: 0,
    finishPlace: null,
    rebuys: 0,
    seat: null,
    stack: 1000,
    status: "active",
    table: null,
    ...overrides,
  };
}

function createSupabaseMock(options: {
  blindLevelRows?: Array<Record<string, unknown>>;
  clientBotAccount?: Record<string, number> | null;
  existingBountyLog?: unknown;
  screenResult?: Record<string, unknown>;
  insertErrors?: Array<{ message: string }>;
  recentBountyLog?: unknown;
} = {}) {
  const passUpdates: unknown[] = [];
  // Passes are counted inside the write now, so the change arrives as one RPC call.
  const passAdjustments: unknown[] = [];
  const timerUpdate = vi.fn((payload: unknown) => ({
    eq: vi.fn(async () => ({ data: payload, error: null })),
  }));
  const bountyLogUpdate = vi.fn((payload: unknown) => ({
    eq: vi.fn(() => ({
      eq: vi.fn(async () => ({ data: payload, error: null })),
    })),
  }));
  const insertPayloads: unknown[] = [];
  const createBountyLogSelectChain = () => {
    const filters: Array<[string, unknown]> = [];
    const chain = {
      eq: vi.fn((column: string, value: unknown) => {
        filters.push([column, value]);
        return chain;
      }),
      gte: vi.fn((column: string, value: unknown) => {
        filters.push([column, value]);
        return chain;
      }),
      limit: vi.fn(() => chain),
      maybeSingle: vi.fn(async () => {
        const clientRequestId = filters.find(([column]) => column === "client_request_id")?.[1];
        if (clientRequestId) {
          return { data: options.existingBountyLog ?? null, error: null };
        }

        const eliminatedId = filters.find(([column]) => column === "eliminated_id")?.[1];
        if (eliminatedId) {
          return { data: options.recentBountyLog ?? null, error: null };
        }

        return { data: null, error: null };
      }),
      order: vi.fn(() => chain),
    };

    return chain;
  };

  return {
    from: vi.fn((table: string) => {
      if (table === "tournaments") {
        return {
          select: vi.fn(() => ({
            limit: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: { id: "tournament-1", public_token: "public-token" },
                error: null,
              })),
            })),
          })),
        };
      }

      if (table === "timer_state") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: vi.fn(async () => ({ data: timerStateRow, error: null })),
            })),
          })),
          update: timerUpdate,
        };
      }

      if (table === "blind_levels") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(async () => ({ data: options.blindLevelRows ?? [], error: null })),
            })),
          })),
        };
      }

      if (table === "bounty_log") {
        return {
          select: vi.fn(createBountyLogSelectChain),
          insert: vi.fn((payload: unknown) => ({
            select: vi.fn(() => ({
              single: vi.fn(async () => {
                insertPayloads.push(payload);
                const error = options.insertErrors?.shift() ?? null;
                return { data: error ? null : { id: "bounty-1" }, error };
              }),
            })),
          })),
          update: bountyLogUpdate,
        };
      }

      if (table === "client_bot_users") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({
                data: options.clientBotAccount ?? { free_entries: 0 },
                error: null,
              })),
            })),
          })),
          update: vi.fn((payload: unknown) => {
            passUpdates.push(payload);
            return { eq: vi.fn(async () => ({ data: payload, error: null })) };
          }),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    }),
    bountyLogUpdate,
    insertPayloads,
    passAdjustments,
    passUpdates,
    timerUpdate,
    rpc: vi.fn(async (fnName: string, args: RecordPlayerEliminationArgs) => {
      if (fnName === "record_screen_elimination") return { data: options.screenResult, error: null };
      if (fnName === "record_player_elimination") {
        const { recordPtsElimination } = await import("@/lib/pts-rating");
        const extras = await mocks.loadTournamentExtras("tournament-1", null);
        const res = recordPtsElimination({
          bountyChipAward: args.p_bounty_chip_award,
          eliminatedId: args.p_eliminated_id,
          isBounty: args.p_is_bounty,
          killers: args.p_killers,
          mysteryPoints: args.p_mystery_points,
          players: extras.players,
          usesReentry: args.p_uses_reentry,
        });
        return {
          data: {
            players: res.players,
            finishPlace: res.finishPlace,
            tournamentFinished: res.tournamentFinished,
          },
          error: null,
        };
      }
      if (fnName === "adjust_free_entries") {
        const adjust = args as unknown as { p_delta: number };
        passAdjustments.push(adjust);
        const account = (options.clientBotAccount ?? {}) as Record<string, number>;
        const held = Number(account.free_entries ?? 0);
        return {
          data: { after: Math.max(0, held + adjust.p_delta), before: held },
          error: null,
        };
      }
      return { data: null, error: null };
    }),
  };
}

describe("TMA eliminations route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.syncTournamentToSheets.mockResolvedValue(undefined);
    mocks.appendFreeEntryGrant.mockResolvedValue(null);
  });

  it("announces the remaining ten from the recorded knockout even in a nine-seat format", async () => {
    const nicknames = Array.from({ length: 10 }, (_, index) => `Финалист ${index + 1}`);
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 123 });
    const sendPoll = vi.fn();
    mocks.getClientBot.mockReturnValueOnce({ api: { sendMessage, sendPoll } });
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: "admin-1" });
    mocks.loadTournamentExtras.mockResolvedValue(mergeTournamentExtras({
      players: [player("out", "Выбывший"), ...nicknames.map((name, index) => player(String(index), name))],
      settings: { maxPlayersPerTable: 9 },
    }));

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(new Request("http://localhost/api/tma/eliminations", {
      method: "POST",
      body: JSON.stringify({ eliminated_id: "out" }),
    }));

    expect(response.status).toBe(200);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(
      "@majesticpokerptz",
      ["Финальный стол сегодня:", ...nicknames, "КТО ЗАБЕРЕТ ТОП-1?"].join("\n\n"),
      expect.objectContaining({ entities: expect.any(Array) }),
    );
    expect(sendPoll).not.toHaveBeenCalled();
  });

  it("clears players when the final elimination finishes the tournament", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("winner", "Winner"), player("out", "Out")],
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ eliminated_id: "out" }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({
        p_eliminated_id: "out",
      }),
    );
    expect(supabase.timerUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        current_level_index: 0,
        status: "finished",
      }),
    );
    expect(mocks.saveTournamentExtras).toHaveBeenCalledWith(
      // The desk keeps a copy of the standings for the hour it takes the room to
      // settle up; the room itself is cleared.
      expect.objectContaining({ players: [], raffle: null, raffleHistory: [] }),
      "/admin/players",
      supabase,
    );

    // Achievement stats must be counted from the final standings BEFORE the
    // roster is wiped, otherwise accumulate_client_bot_stats reads an empty list.
    const accumulateRpcIndex = supabase.rpc.mock.calls.findIndex(
      ([fnName]) => fnName === "accumulate_client_bot_stats",
    );
    expect(accumulateRpcIndex).toBeGreaterThanOrEqual(0);
    const accumulateOrder = supabase.rpc.mock.invocationCallOrder[accumulateRpcIndex];
    const clearPlayersOrder = mocks.saveTournamentExtras.mock.invocationCallOrder[0];
    expect(accumulateOrder).toBeLessThan(clearPlayersOrder);
  });

  it("hands the winner a free pass when the final elimination finishes the tournament", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("winner", "Winner"), player("out", "Out")],
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ eliminated_id: "out" }),
      }),
    );

    expect(mocks.grantWinnerPass).toHaveBeenCalledTimes(1);
    const [, standings] = mocks.grantWinnerPass.mock.calls[0];
    expect(standings.find((item: TournamentPlayer) => item.id === "winner")?.finishPlace).toBe(1);
  });

  it("pays no winner pass for a knockout that leaves the tournament running", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("a", "A"), player("b", "B"), player("out", "Out")],
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ eliminated_id: "out" }),
      }),
    );

    expect(mocks.grantWinnerPass).not.toHaveBeenCalled();
  });

  it("ignores requested re-entry when re-entry is disabled", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("a", "A"), player("b", "B"), player("out", "Out")],
        settings: {
          reentryEnabled: false,
        },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ eliminated_id: "out", uses_reentry: true }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({
        p_eliminated_id: "out",
        p_uses_reentry: false,
      }),
    );
    expect(mocks.syncTournamentToSheets).toHaveBeenCalled();
  });

  it("ignores requested re-entry when the player reached the re-entry limit", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          player("a", "A"),
          player("b", "B"),
          { ...player("out", "Out"), rebuys: 2 },
        ],
        settings: {
          maxReentries: 2,
          reentryEnabled: true,
        },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ eliminated_id: "out", uses_reentry: true }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({
        p_eliminated_id: "out",
        p_uses_reentry: false,
      }),
    );
    expect(mocks.syncTournamentToSheets).toHaveBeenCalled();
  });

  it("rejects duplicate elimination when the player is no longer active", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          player("a", "A"),
          player("b", "B"),
          { ...player("out", "Out"), status: "eliminated", finishPlace: 3 },
        ],
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ eliminated_id: "out" }),
      }),
    );

    expect(response.status).toBe(409);
    expect(mocks.saveTournamentExtras).not.toHaveBeenCalled();
    expect(mocks.syncTournamentToSheets).not.toHaveBeenCalled();
  });

  it("returns the existing elimination when the client request id was already recorded", async () => {
    const supabase = createSupabaseMock({ existingBountyLog: { id: "bounty-existing" } });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ client_request_id: "request-1", eliminated_id: "out", uses_reentry: true }),
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ duplicate: true, elimination: { id: "bounty-existing" } });
    expect(mocks.loadTournamentExtras).not.toHaveBeenCalled();
    expect(mocks.saveTournamentExtras).not.toHaveBeenCalled();
    expect(mocks.syncTournamentToSheets).not.toHaveBeenCalled();
  });

  it("returns the recent elimination when the same player was recorded in the last 30 seconds", async () => {
    const supabase = createSupabaseMock({ recentBountyLog: { id: "bounty-recent", eliminated_id: "out" } });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ eliminated_id: "out", uses_reentry: false }),
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ duplicate: true, elimination: { id: "bounty-recent", eliminated_id: "out" } });
    expect(mocks.loadTournamentExtras).not.toHaveBeenCalled();
    expect(mocks.saveTournamentExtras).not.toHaveBeenCalled();
    expect(mocks.syncTournamentToSheets).not.toHaveBeenCalled();
  });

  it("retries bounty log insert without snapshot columns when the database migration is not deployed yet", async () => {
    const supabase = createSupabaseMock({
      insertErrors: [{ message: "Could not find the 'players_before' column of 'bounty_log'" }],
    });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("a", "A"), player("b", "B"), player("out", "Out")],
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ eliminated_id: "out" }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.insertPayloads).toHaveLength(2);
    expect(supabase.insertPayloads[0]).toMatchObject({
      players_after: expect.any(Array),
      players_before: expect.any(Array),
      uses_reentry: false,
    });
    expect(supabase.insertPayloads[1]).not.toHaveProperty("players_after");
    expect(supabase.insertPayloads[1]).not.toHaveProperty("players_before");
    expect(supabase.insertPayloads[1]).not.toHaveProperty("uses_reentry");
    expect(supabase.insertPayloads[1]).not.toHaveProperty("mystery_bounty_points");
  });

  it("dealer revenge: auto-awards dealer knockout points when the eliminated player carries the dealer label", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          player("killer", "Killer"),
          player("other", "Other"),
          { ...player("dealer", "Дилер Вася"), label: "дилер" },
        ],
        settings: { isBounty: true, bountyType: "dealer" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "dealer",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
          // The client never decides dealer points — a stale/garbage value must be ignored.
          mystery_bounty_points: 999,
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({
        p_eliminated_id: "dealer",
        p_mystery_points: 100,
      }),
    );
  });

  it("dealer revenge: detects the dealer via the persistent per-nickname label store", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("killer", "Killer"), player("other", "Other"), player("dealer", "Дилер Вася")],
        playerLabels: { "дилер вася": "дилер" },
        settings: { isBounty: true, bountyType: "dealer" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "dealer",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_mystery_points: 100 }),
    );
  });

  it("dealer revenge: a regular knockout awards no points even if the client sends some", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("killer", "Killer"), player("other", "Other"), player("out", "Out")],
        settings: { isBounty: true, bountyType: "dealer" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
          mystery_bounty_points: 999,
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_mystery_points: 0 }),
    );
  });

  it("mystery mode: a points card pays exactly what the dealer tapped", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("killer", "Killer"), player("other", "Other"), player("out", "Out")],
        settings: { isBounty: true, bountyType: "mystery" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
          mystery_prizes: [{ killerId: "killer", prize: { amount: 40, kind: "points" } }],
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({
        p_mystery_points: 40,
        p_killers: [expect.objectContaining({ id: "killer", mysteryPoints: 40 })],
      }),
    );
  });

  it("mystery mode: a card nobody can audit pays nothing", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("killer", "Killer"), player("other", "Other"), player("out", "Out")],
        settings: { isBounty: true, bountyType: "mystery" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
          mystery_prizes: [{ killerId: "killer", prize: { amount: 999, kind: "points" } }],
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_mystery_points: 0 }),
    );
  });

  const bigBlindLevelRows = [
    {
      id: "level-1",
      level_order: 1,
      small_blind: 50,
      big_blind: 100,
      ante: 0,
      reentry_closes: false,
      double_reentry_available: false,
      duration_seconds: 1200,
      is_break: false,
      break_duration_seconds: 0,
    },
  ];

  it("mystery mode: a big-blind card is counted at the level in play", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("killer", "Killer"), player("other", "Other"), player("out", "Out")],
        settings: { isBounty: true, bountyType: "mystery" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
          mystery_prizes: [{ killerId: "killer", prize: { amount: 2, kind: "bigBlinds" } }],
        }),
      }),
    );

    expect(response.status).toBe(200);
    // 2 cards × the 100 big blind in play = 200 chips on the killer's stack.
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({
        p_killers: [expect.objectContaining({ bountyChips: 200, mysteryPoints: 0 })],
      }),
    );
  });

  it("mystery mode: every killer draws their own card in a split knockout", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("a", "A"), player("b", "B"), player("other", "Other"), player("out", "Out")],
        settings: { isBounty: true, bountyType: "mystery" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [
            { id: "a", name: "A", share: 0.5 },
            { id: "b", name: "B", share: 0.5 },
          ],
          mystery_prizes: [
            { killerId: "a", prize: { amount: 60, kind: "points" } },
            { killerId: "b", prize: { amount: 1, kind: "bigBlinds" } },
          ],
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({
        p_killers: [
          expect.objectContaining({ id: "a", bountyChips: 0, mysteryPoints: 60 }),
          expect.objectContaining({ id: "b", bountyChips: 100, mysteryPoints: 0 }),
        ],
      }),
    );
  });

  it("mystery mode: says so when the database never applied the big blinds", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("killer", "Killer"), player("other", "Other"), player("out", "Out")],
        settings: { isBounty: true, bountyType: "mystery" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
          mystery_prizes: [{ killerId: "killer", prize: { amount: 1, kind: "bigBlinds" } }],
        }),
      }),
    );

    // The mock runs the pre-migration maths, where a mystery knockout adds no chips.
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      prizeWarning: expect.stringContaining("202609040005"),
    });
  });

  it("uses the committed card for the log, desk and hall without paying a second time", async () => {
    const players = [player("out", "Out"), player("killer", "Killer"), player("third", "Third")];
    const killer = { id: "killer", name: "Killer", share: 1, bountyChips: 0, mysteryPoints: 0,
      screenCard: { id: "pass", kind: "pass", amount: 2, label: "Две проходки", session: "run", passAccountId: "private" } };
    const elimination = { id: "prize-log", killers: [killer] };
    const supabase = createSupabaseMock({ screenResult: { players, elimination, finishPlace: null } });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(mergeTournamentExtras({
      players, settings: { isBounty: true, bountyType: "mystery", sheetsSessionStartedAt: "run",
        mysteryScreen: { ...initialScreenDeck, enabled: true } },
    }));
    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(new Request("http://localhost/api/tma/eliminations", {
      method: "POST",
      body: JSON.stringify({ eliminated_id: "out", mystery_screen: true, killers: [{ id: "killer", share: 1 }] }),
    }));
    expect(await response.json()).toMatchObject({ elimination, mysteryPasses: [{ granted: true, count: 2, nickname: "Killer" }] });
    expect(supabase.rpc).toHaveBeenCalledWith("record_screen_elimination", expect.objectContaining({
      winners: [{ id: "killer" }], deck: initialScreenDeck.prizes, session_start: "run",
    }));
    expect(supabase.insertPayloads).toEqual([]);
    expect(supabase.passAdjustments).toEqual([]);
    expect(mocks.appendFreeEntryGrant).toHaveBeenCalledExactlyOnceWith({ source: "mystery", count: 2, nickname: "Killer" });
    await vi.waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith("push_tournament_knockout", expect.objectContaining({
      p_knockout: expect.objectContaining({
        mysteryCards: [{ name: "Killer", chips: 0, kind: "pass", amount: 2, label: "Две проходки" }],
      }),
    })));
  });

  it("rejects stale manual cards when the screen draw is enabled", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(mergeTournamentExtras({
      players: [player("out", "Out"), player("killer", "Killer")],
      settings: { isBounty: true, bountyType: "mystery", mysteryScreen: { ...initialScreenDeck, enabled: true } },
    }));
    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(new Request("http://localhost/api/tma/eliminations", {
      method: "POST",
      body: JSON.stringify({ eliminated_id: "out", killers: [{ id: "killer", share: 1 }],
        mystery_prizes: [{ killerId: "killer", prize: { kind: "pass" } }] }),
    }));
    expect(response.status).toBe(409);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("mystery mode: a pass card credits the profile and reaches the ledger", async () => {
    const supabase = createSupabaseMock({ clientBotAccount: { free_entries: 2 } });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          player("killer", "Killer", { telegramId: 777 }),
          player("other", "Other"),
          player("out", "Out"),
        ],
        settings: { isBounty: true, bountyType: "mystery" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
          mystery_prizes: [{ killerId: "killer", prize: { kind: "pass" } }],
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.passAdjustments).toEqual([
      expect.objectContaining({ p_delta: 1 }),
    ]);
    expect(mocks.appendFreeEntryGrant).toHaveBeenCalledWith({
      count: 1,
      nickname: "Killer",
      source: "mystery",
    });
    await expect(response.json()).resolves.toMatchObject({
      mysteryPasses: [{ granted: true, nickname: "Killer" }],
    });
  });

  it("mystery mode: a pass for a player without Telegram still reaches the ledger", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("killer", "Killer"), player("other", "Other"), player("out", "Out")],
        settings: { isBounty: true, bountyType: "mystery" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
          mystery_prizes: [{ killerId: "killer", prize: { kind: "pass" } }],
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.passUpdates).toEqual([]);
    expect(mocks.appendFreeEntryGrant).toHaveBeenCalledTimes(1);
    expect(supabase.insertPayloads).toMatchObject([{
      killers: [{ name: "Killer", guestPassId: expect.any(String), guestPassCount: 1 }],
    }]);
    await expect(response.json()).resolves.toMatchObject({
      mysteryPasses: [{ granted: false, saved: true, nickname: "Killer" }],
    });
  });

  it("Bounty special prices each knockout, including repeats, splits and undo, without double counting", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    const extras = mergeTournamentExtras({
      players: [player("a", "Alpha"), player("b", "Beta"), player("c", "Ace High"), player("d", "ТУЗ"), player("e", "Other")],
      settings: {
        isBounty: true, bountyType: "standard", bountySpecial: { nicknames: ["ace_high", "Туз"], points: 50 },
        reentryEnabled: true, maxReentries: 3,
      },
      pts: { bountyPoints: 10 },
    });
    mocks.loadTournamentExtras.mockResolvedValue(extras);
    const { POST } = await import("@/app/api/tma/eliminations/route");
    const knockOut = async (id: string, split = false, reentry = false) => {
      const response = await POST(new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: id, bounty_split: split, uses_reentry: reentry, mystery_bounty_points: 999,
          killers: [
            { id: "a", name: "Alpha", share: split ? 0.5 : 1, mysteryPoints: 999 },
            ...(split ? [{ id: "b", name: "Beta", share: 0.5 }] : []),
          ],
        }),
      }));
      expect(response.status).toBe(200);
      const log = supabase.insertPayloads.at(-1) as Parameters<typeof getTargetedEliminationRollbackPlayers>[0] & {
        players_after: TournamentPlayer[];
      };
      extras.players = log.players_after;
      return log;
    };

    expect((await knockOut("c", false, true)).mystery_bounty_points).toBe(50);
    expect(extras.players[2]).toMatchObject({ status: "active", rebuys: 1 });
    const split = await knockOut("c", true);
    expect(split.killers).toMatchObject([
      { id: "a", share: 0.5, mysteryPoints: 25, bountyChips: 100 },
      { id: "b", share: 0.5, mysteryPoints: 25, bountyChips: 100 },
    ]);
    expect((await knockOut("e")).mystery_bounty_points).toBe(10);
    const undo = await knockOut("d");
    expect(extras.players[0]).toMatchObject({ mysteryBountyPoints: 135, bountyCount: 3.5 });
    const restored = getTargetedEliminationRollbackPlayers(undo, extras.players);
    expect(restored[0]).toMatchObject({ mysteryBountyPoints: 85, bountyCount: 2.5, stack: 1500 });
    expect(restored[3].status).toBe("active");
    const placed = restored.map((p, index) => ({ ...p, finishPlace: index + 1 }));
    const scoring = getTournamentPtsSettings(extras);
    const rows = buildTournamentResultRows(placed, scoring);
    expect(rows[0]).toMatchObject({ points: 85, knockouts: 2.5 });
    expect(rows[1]).toMatchObject({ points: 25, knockouts: 0.5 });
    const finished = getFinishTournamentExtrasPatch(placed, new Date(), extras).settling!;
    expect(buildPtsStandingsRows(finished.players, finished.scoring!)[0])
      .toMatchObject({ points: 85, bountyCount: 2.5, mysteryPoints: null });
  });

  it("asks the desk to refresh a stale special price before writing a knockout", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(mergeTournamentExtras({
      players: [player("a", "Alpha"), player("b", "Beta")],
      settings: { isBounty: true, bountyType: "standard", bountySpecial: { nicknames: ["Beta"], points: 50 } },
    }));
    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(new Request("http://localhost/api/tma/eliminations", {
      method: "POST",
      body: JSON.stringify({ eliminated_id: "b", expected_special_points: 30, killers: [{ id: "a", share: 1 }] }),
    }));
    expect(response.status).toBe(409);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("standard bounty: awards the 2-big-blind stack reward to the killer", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("killer", "Killer"), player("other", "Other"), player("out", "Out")],
        settings: { isBounty: true, bountyType: "standard" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
        }),
      }),
    );

    expect(response.status).toBe(200);
    // 100 BB × 2 (no break before the current level) = 200 chips.
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_bounty_chip_award: 200 }),
    );
  });

  it("mystery mode: no 2-big-blind stack reward (side points only)", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("killer", "Killer"), player("other", "Other"), player("out", "Out")],
        settings: { isBounty: true, bountyType: "mystery" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
          mystery_bounty_points: 120,
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_bounty_chip_award: 0 }),
    );
  });

  it("dealer revenge: awards side points and the 3-big-blind stack reward for knocking out the dealer", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          player("killer", "Killer"),
          player("other", "Other"),
          { ...player("dealer", "Дилер Вася"), label: "дилер" },
        ],
        settings: { isBounty: true, bountyType: "dealer" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "dealer",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
        }),
      }),
    );

    expect(response.status).toBe(200);
    // 100 BB × 3 = 300 chips on top of the dealer knockout points.
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_bounty_chip_award: 300, p_mystery_points: 100 }),
    );
  });

  it("dealer revenge: no stack reward for a regular (non-dealer) knockout", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("killer", "Killer"), player("other", "Other"), player("out", "Out")],
        settings: { isBounty: true, bountyType: "dealer" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_bounty_chip_award: 0, p_mystery_points: 0 }),
    );
  });

  it("wanted bounty: awards side points and the 3-big-blind stack reward for a re-entered player", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          player("killer", "Killer"),
          player("other", "Other"),
          { ...player("wanted", "Wanted"), rebuys: 1 },
        ],
        settings: { isBounty: true, bountyType: "wanted" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "wanted",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
          // The client never decides wanted points — a stale/garbage value must be ignored.
          mystery_bounty_points: 999,
        }),
      }),
    );

    expect(response.status).toBe(200);
    // 100 BB × 3 = 300 chips, plus the fixed 60 side points.
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_bounty_chip_award: 300, p_mystery_points: 60 }),
    );
  });

  it("wanted bounty: a first-bullet knockout pays 2 big blinds without PTS points", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("killer", "Killer"), player("other", "Other"), player("out", "Out")],
        pts: { bountyPoints: 30 },
        settings: { isBounty: true, bountyType: "wanted" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
          // The client never decides the points — a stale/garbage value must be ignored.
          mystery_bounty_points: 999,
        }),
      }),
    );

    expect(response.status).toBe(200);
    // 100 BB × 2 = 200 chips.
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_bounty_chip_award: 200, p_mystery_points: 0 }),
    );
  });

  it("progressive bounty: pays the base head price for a player who scored nothing yet", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("killer", "Killer"), player("other", "Other"), player("out", "Out")],
        settings: { isBounty: true, bountyType: "progressive" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
          // The client never decides progressive points — a stale value must be ignored.
          mystery_bounty_points: 999,
        }),
      }),
    );

    expect(response.status).toBe(200);
    // Base head price, plus the 2-big-blind stack reward every knockout pays here:
    // 100 BB × 2 (no break before the current level) = 200 chips.
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_bounty_chip_award: 200, p_mystery_points: 30, p_progressive: true }),
    );
  });

  it("progressive bounty: the stack reward is split between the killers of one knockout", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          player("killer", "Killer"),
          player("second", "Second"),
          player("other", "Other"),
          player("out", "Out"),
        ],
        settings: { isBounty: true, bountyType: "progressive" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          bounty_split: true,
          killers: [
            { id: "killer", name: "Killer", share: 0.5 },
            { id: "second", name: "Second", share: 0.5 },
          ],
        }),
      }),
    );

    expect(response.status).toBe(200);
    // The award is one 2-big-blind reward for the knockout, halved by the shares.
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({
        p_bounty_chip_award: 200,
        p_killers: [
          expect.objectContaining({ id: "killer", bountyChips: 100 }),
          expect.objectContaining({ id: "second", bountyChips: 100 }),
        ],
        p_progressive: true,
      }),
    );
  });

  it("progressive bounty: a head grown by three knockouts pays 30 + 3 × 20", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          player("killer", "Killer"),
          player("other", "Other"),
          { ...player("hunter", "Hunter"), bountyCount: 3, progressiveKnockouts: 3 },
        ],
        settings: { isBounty: true, bountyType: "progressive" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "hunter",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_mystery_points: 90, p_progressive: true }),
    );
  });

  it("progressive bounty: a re-entered player is back to the base head price", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          player("killer", "Killer"),
          player("other", "Other"),
          // Three knockouts in total, but the cycle was reset by the re-entry.
          { ...player("hunter", "Hunter"), bountyCount: 3, progressiveKnockouts: 0, rebuys: 1 },
        ],
        settings: { isBounty: true, bountyType: "progressive" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "hunter",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_mystery_points: 30 }),
    );
  });

  it("progressive bounty: allows a re-entry beyond the configured limit while the window is open", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: bigBlindLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          player("killer", "Killer"),
          player("other", "Other"),
          { ...player("out", "Out"), rebuys: 5 },
        ],
        settings: {
          isBounty: true,
          bountyType: "progressive",
          maxReentries: 2,
          reentryEnabled: true,
        },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({
          eliminated_id: "out",
          killers: [{ id: "killer", name: "Killer", share: 1 }],
          uses_reentry: true,
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_uses_reentry: true }),
    );
  });

  const doubleReentryLevelRows = [
    {
      id: "level-1",
      level_order: 1,
      small_blind: 50,
      big_blind: 100,
      ante: 0,
      reentry_closes: false,
      double_reentry_available: true,
      duration_seconds: 1200,
      is_break: false,
      break_duration_seconds: 0,
    },
  ];

  it("regular format: accepts a double re-entry when the level allows it", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: doubleReentryLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("a", "A"), player("b", "B"), player("out", "Out")],
        settings: { reentryEnabled: true, maxReentries: 2 },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ eliminated_id: "out", uses_reentry: true, reentry_double: true }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_uses_reentry: true, p_reentry_double: true }),
    );
  });

  it("phoenix format: refuses a double re-entry even when the level allows it", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: doubleReentryLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("a", "A"), player("b", "B"), player("out", "Out")],
        settings: { reentryEnabled: true, maxReentries: 2, tournamentFormat: "phoenix" },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ eliminated_id: "out", uses_reentry: true, reentry_double: true }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_uses_reentry: true, p_reentry_double: false }),
    );
  });

  it("wanted bounty: allows re-entry beyond the configured limit while the window is open", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          player("a", "A"),
          player("b", "B"),
          { ...player("out", "Out"), rebuys: 5 },
        ],
        settings: {
          isBounty: true,
          bountyType: "wanted",
          maxReentries: 1,
          reentryEnabled: true,
        },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ eliminated_id: "out", uses_reentry: true }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({
        p_eliminated_id: "out",
        p_uses_reentry: true,
      }),
    );
  });

  it("wanted bounty: accepts the first double re-entry when the level allows it", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: doubleReentryLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [player("a", "A"), player("b", "B"), player("out", "Out")],
        settings: { isBounty: true, bountyType: "wanted", reentryEnabled: true },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ eliminated_id: "out", uses_reentry: true, reentry_double: true }),
      }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_uses_reentry: true, p_reentry_double: true }),
    );
  });

  it("wanted bounty: refuses a second double re-entry for the same player", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: doubleReentryLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          player("a", "A"),
          player("b", "B"),
          { ...player("out", "Out"), rebuys: 1, doubleRebuys: 1 },
        ],
        settings: { isBounty: true, bountyType: "wanted", reentryEnabled: true },
      }),
    );

    const { POST } = await import("@/app/api/tma/eliminations/route");
    const response = await POST(
      new Request("http://localhost/api/tma/eliminations", {
        method: "POST",
        body: JSON.stringify({ eliminated_id: "out", uses_reentry: true, reentry_double: true }),
      }),
    );

    expect(response.status).toBe(200);
    // The re-entry itself still goes through — only the x2 option is downgraded.
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({ p_uses_reentry: true, p_reentry_double: false }),
    );
  });
});
