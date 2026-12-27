import { beforeEach, describe, expect, it, vi } from "vitest";
import { mergeTournamentExtras } from "@/lib/tournament-extras-shared";

const mocks = vi.hoisted(() => ({
  syncTournamentToSheets: vi.fn(),
  loadTournamentExtras: vi.fn(),
  requireTmaAuth: vi.fn(),
  saveTournamentExtras: vi.fn(),
}));

vi.mock("@/lib/tma/require-auth", () => ({
  requireTmaAuth: mocks.requireTmaAuth,
}));

vi.mock("@/lib/google-sheets", () => ({
  syncTournamentToSheets: mocks.syncTournamentToSheets,
}));

vi.mock("@/lib/tournament-extras", () => ({
  loadTournamentExtras: mocks.loadTournamentExtras,
  saveTournamentExtras: mocks.saveTournamentExtras,
}));

vi.mock("@/lib/realtime/broadcast", () => ({
  broadcastPublicState: vi.fn(async () => {}),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => Response.json(body, init),
  },
  after: (fn: () => void) => {
    fn();
  },
}));

function createSupabaseMock(
  options: {
    blindLevelRows?: Array<Record<string, unknown>>;
    clientBotUsers?: Array<Record<string, unknown>>;
    eventRows?: Array<Record<string, unknown>>;
    freeReentryEventId?: string;
  } = {},
) {
  const bountyLogDelete = vi.fn(() => ({
    eq: vi.fn(() => ({
      eq: vi.fn(async () => ({ data: null, error: null })),
    })),
  }));
  // Restoring a player claims the log row first (update ... .select), and cancelling a
  // knockout marks it the same way, so the chain has to answer to both.
  const bountyLogUpdate = vi.fn((payload: unknown) => {
    const chain = {
      eq: vi.fn(() => chain),
      select: vi.fn(async () => ({ data: [{ id: "elim-1" }], error: null })),
      then: (resolve: (value: { data: unknown; error: null }) => unknown) =>
        resolve({ data: payload, error: null }),
    };

    return chain;
  });
  const bountyLogRows: unknown[] = [];
  const bountyLogInsert = vi.fn((payload: unknown) => ({
    select: vi.fn(() => ({
      single: vi.fn(async () => ({ data: payload, error: null })),
    })),
  }));

  return {
    bountyLogDelete,
    bountyLogInsert,
    bountyLogRows,
    bountyLogUpdate,
    from: vi.fn((table: string) => {
      if (table === "tournaments") {
        return {
          select: vi.fn(() => ({
            limit: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: { id: "tournament-1" },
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
              single: vi.fn(async () => ({ data: null, error: null })),
            })),
          })),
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
          delete: bountyLogDelete,
          insert: bountyLogInsert,
          select: vi.fn(() => {
            const chain = {
              eq: vi.fn(() => chain),
              limit: vi.fn(() => chain),
              maybeSingle: vi.fn(async () => ({
                data: bountyLogRows[0] ?? null,
                error: null,
              })),
              order: vi.fn(() => chain),
            };
            return chain;
          }),
          update: bountyLogUpdate,
        };
      }

      if (table === "client_bot_users") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              limit: vi.fn(async () => ({ data: options.clientBotUsers ?? [], error: null })),
            })),
          })),
          update: vi.fn(() => ({ eq: vi.fn(async () => ({ data: null, error: null })) })),
        };
      }

      if (table === "tournament_events") {
        const query = {
          order: () => query,
          eq: () => query,
          range: async () => ({ data: options.eventRows ?? [], error: null }),
        };
        return { select: () => query };
      }

      if (table === "event_signups") {
        return {
          select: () => ({
            eq: (_column: string, eventId: string) => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { free_reentry: options.freeReentryEventId === eventId },
                  error: null,
                }),
              }),
            }),
          }),
          update: () => {
            const query = {
              eq: () => query,
              in: () => query,
              select: async () => ({ data: [], error: null }),
            };
            return query;
          },
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    }),
    rpc: vi.fn(async (fnName: string, args: any) => {
      if (fnName === "delete_tournament_player") {
        return { data: [], error: null };
      }
      if (fnName === "move_tournament_player") {
        return {
          data: {
            id: args.p_player_id,
            table: args.p_table,
            name: "Player 1",
            status: "active",
            seat: 1,
            stack: 1000,
            rebuys: 0,
            addons: 0,
            bountyCount: 0,
          },
          error: null,
        };
      }
      if (fnName === "update_tournament_player") {
        return {
          data: {
            id: args.p_player_id,
            name: "Player 1",
            status: "active",
            stack: 1000,
            rebuys: 0,
            addons: 0,
            bountyCount: 0,
            ...args.p_patch,
          },
          error: null,
        };
      }
      if (fnName === "seat_tournament_player") {
        return {
          data: {
            id: args.p_player_id,
            table: args.p_table,
            seat: args.p_seat,
            name: "Player 1",
            status: "active",
            stack: 1000,
            rebuys: 0,
            addons: 0,
            bountyCount: 0,
          },
          error: null,
        };
      }
      if (fnName === "add_tournament_player_addon") {
        return {
          data: {
            id: args.p_player_id,
            addons: 1,
            addonChipsTotal: args.p_chips,
            stack: 1000 + args.p_chips,
            name: "Player 1",
            status: "active",
            seat: 1,
            rebuys: 0,
            bountyCount: 0,
          },
          error: null,
        };
      }
      if (fnName === "cancel_player_elimination") {
        return {
          data: [
            { id: "killer", bountyChipsTotal: 0, bountyCount: 0, stack: 1000, status: "active", name: "Killer", rebuys: 0, seat: 1 },
            { id: "player-out", finishPlace: null, status: "active", name: "Player Out", rebuys: 0, seat: 2, stack: 1000 },
            { id: "later-out", finishPlace: 4, status: "eliminated", name: "Later Out", rebuys: 0, seat: 3, stack: 1000 },
          ],
          error: null,
        };
      }
      if (fnName === "record_player_elimination") {
        return {
          data: {
            players: [
              {
                id: "player-out",
                name: "Player Out",
                status: "active",
                finishPlace: null,
                rebuys: 1,
                doubleRebuys: args.p_reentry_double ? 1 : 0,
                seat: 2,
                stack: 1000,
                addons: 0,
                bountyCount: 0,
              },
            ],
            finishPlace: null,
            tournamentFinished: false,
          },
          error: null,
        };
      }
      if (fnName === "append_tournament_player") {
        return {
          data: {
            ...args.p_player,
            registrationNumber: 2,
            table: args.p_table_number,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    }),
  };
}

function createSupabaseMockWithMissingAppendRpc() {
  const base = createSupabaseMock();
  return {
    ...base,
    rpc: vi.fn(async (fnName: string, args: any) => {
      if (fnName === "append_tournament_player") {
        return {
          data: null,
          error: {
            code: "PGRST202",
            message: "Could not find the function public.append_tournament_player",
          },
        };
      }
      return base.rpc(fnName, args);
    }),
  };
}

describe("TMA players route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("returns a special price for the selected nickname even after a re-entry", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(mergeTournamentExtras({
      settings: { isBounty: true, bountyType: "standard", bountySpecial: { nicknames: ["Ace_High"], points: 50 } },
      pts: { bountyPoints: 10 },
      players: [
        { id: "a", name: "Ace High", rebuys: 1, status: "active" },
        { id: "b", name: "Ace", status: "active" },
      ],
    }));
    const { GET } = await import("@/app/api/tma/players/route");
    const data = await (await GET(new Request("http://localhost/api/tma/players"))).json();
    expect(data.ptsBountyPoints).toBe(10);
    expect(data.players[0].specialBountyPoints).toBe(50);
    expect(data.players[1].specialBountyPoints).toBeUndefined();
  });

  it("returns table count from tournament settings", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        settings: {
          tablesCount: 4,
        },
      }),
    );

    const { GET } = await import("@/app/api/tma/players/route");
    const response = await GET(new Request("http://localhost/api/tma/players"));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.tablesCount).toBe(4);
    expect(mocks.loadTournamentExtras).toHaveBeenCalledWith("tournament-1", supabase);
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

  it("offers the double re-entry in the regular format when the level allows it", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: doubleReentryLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        settings: { reentryEnabled: true },
      }),
    );

    const { GET } = await import("@/app/api/tma/players/route");
    const response = await GET(new Request("http://localhost/api/tma/players"));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.doubleReentryAvailable).toBe(true);
  });

  it("hides the double re-entry in the PHOENIX format even when the level allows it", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: doubleReentryLevelRows });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        settings: { reentryEnabled: true, tournamentFormat: "phoenix" },
      }),
    );

    const { GET } = await import("@/app/api/tma/players/route");
    const response = await GET(new Request("http://localhost/api/tma/players"));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.doubleReentryAvailable).toBe(false);
  });

  it("moves a player to another table", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        settings: {
          tablesCount: 4,
        },
        players: [
          {
            id: "player-1",
            addons: 0,
            addonChipsTotal: 0,
            bountyCount: 0,
            finishPlace: null,
            name: "Player 1",
            rebuys: 0,
            seat: 1,
            stack: 1000,
            status: "active",
            table: 1,
          },
        ],
      }),
    );

    const { PATCH } = await import("@/app/api/tma/players/[id]/route");
    const response = await PATCH(
      new Request("http://localhost/api/tma/players/player-1", {
        method: "PATCH",
        body: JSON.stringify({ action: "move_table", table: 3 }),
      }),
      { params: Promise.resolve({ id: "player-1" }) },
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.player.table).toBe(3);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "move_tournament_player",
      {
        p_tournament_id: "tournament-1",
        p_player_id: "player-1",
        p_table: 3,
      },
    );
  });

  function seatingExtras(player: Record<string, unknown>) {
    return mergeTournamentExtras({
      settings: { maxPlayersPerTable: 9, tablesCount: 3 },
      players: [
        {
          addons: 0,
          addonChipsTotal: 0,
          bountyCount: 0,
          finishPlace: null,
          id: "player-1",
          name: "Player 1",
          rebuys: 0,
          seat: 1,
          stack: 1000,
          status: "active",
          table: 1,
          ...player,
        },
      ],
    });
  }

  async function moveSeat(body: Record<string, unknown>) {
    const { PATCH } = await import("@/app/api/tma/players/[id]/route");
    return PATCH(
      new Request("http://localhost/api/tma/players/player-1", {
        method: "PATCH",
        body: JSON.stringify({ action: "move_seat", ...body }),
      }),
      { params: Promise.resolve({ id: "player-1" }) },
    );
  }

  it("seats a player in the chair the admin picked", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      seatingExtras({ registrationNumber: 5 }),
    );

    const response = await moveSeat({ seat: 4, table: 2 });

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith("seat_tournament_player", {
      p_tournament_id: "tournament-1",
      p_player_id: "player-1",
      p_table: 2,
      p_seat: 4,
    });
    // The number is what the room has been calling them by; a move does not touch it.
    expect(mocks.saveTournamentExtras).not.toHaveBeenCalled();
  });

  // The evening this was written for: a walk-in typed in at the desk, at a table, and
  // out of the draw because a chair never came with a number.
  it("gives a numberless walk-in a number when it seats them", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.saveTournamentExtras.mockResolvedValue(undefined);
    mocks.loadTournamentExtras.mockResolvedValue(
      seatingExtras({ registrationNumber: null, seat: null, table: null }),
    );

    const response = await moveSeat({ seat: 3, table: 3 });
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.player.registrationNumber).toBe(1);
    expect(supabase.rpc).toHaveBeenCalledWith("update_tournament_player", {
      p_patch: { registrationNumber: 1 },
      p_player_id: "player-1",
      p_tournament_id: "tournament-1",
    });
  });

  it("says who is in a chair it cannot give away", async () => {
    const supabase = createSupabaseMock();
    const base = supabase.rpc;
    supabase.rpc = vi.fn(async (fnName: string, args: Record<string, unknown>) =>
      fnName === "seat_tournament_player"
        ? { data: null, error: { message: "Seat already taken by Иван" } }
        : base(fnName, args),
    ) as unknown as typeof supabase.rpc;
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      seatingExtras({ registrationNumber: 5 }),
    );

    const response = await moveSeat({ seat: 4, table: 2 });
    const data = await response.json();

    expect(response.status).toBe(409);
    expect(data.error).toBe("Место 4 за столом 2 занято: Иван");
  });

  // A knocked-out player's chair went to the next walk-in the moment they busted.
  it("refuses to seat a player who is already out", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      seatingExtras({ registrationNumber: 5, status: "eliminated" }),
    );

    const response = await moveSeat({ seat: 4, table: 2 });

    expect(response.status).toBe(409);
    expect(supabase.rpc).not.toHaveBeenCalledWith("seat_tournament_player", expect.anything());
  });

  it("assigns a registration number when an admin adds a player", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        settings: {
          maxPlayersPerTable: 10,
          tablesCount: 3,
        },
        players: [
          {
            id: "player-1",
            addons: 0,
            bountyCount: 0,
            finishPlace: null,
            name: "Player 1",
            rebuys: 0,
            registrationNumber: 1,
            seat: 1,
            stack: 1000,
            status: "active",
            table: 1,
          },
        ],
      }),
    );

    const { POST } = await import("@/app/api/tma/players/route");
    const response = await POST(
      new Request("http://localhost/api/tma/players", {
        method: "POST",
        body: JSON.stringify({ name: "Player 2", table: 1, seat: 2 }),
      }),
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.player.registrationNumber).toBe(2);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "append_tournament_player",
      expect.objectContaining({
        p_player: expect.objectContaining({
          name: "Player 2",
        }),
      }),
    );
  });

  // The desk can name a chair when it types a walk-in in, and the plan it was looking at
  // is a moment old: without this two players were written into one seat.
  it("refuses a chair somebody is already sitting in", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        settings: { maxPlayersPerTable: 10, tablesCount: 3 },
        players: [
          {
            addons: 0,
            bountyCount: 0,
            finishPlace: null,
            id: "player-1",
            name: "Player 1",
            rebuys: 0,
            registrationNumber: 1,
            seat: 1,
            stack: 1000,
            status: "active",
            table: 1,
          },
        ],
      }),
    );

    const { POST } = await import("@/app/api/tma/players/route");
    const response = await POST(
      new Request("http://localhost/api/tma/players", {
        method: "POST",
        body: JSON.stringify({ name: "Player 2", seat: 1, table: 1 }),
      }),
    );
    const data = await response.json();

    expect(response.status).toBe(409);
    expect(data.error).toBe("Место 1 за столом 1 занято: Player 1");
    expect(supabase.rpc).not.toHaveBeenCalledWith("append_tournament_player", expect.anything());
  });

  it("falls back to saving extras when the registration number RPC is not deployed yet", async () => {
    const supabase = createSupabaseMockWithMissingAppendRpc();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        settings: {
          maxPlayersPerTable: 10,
          tablesCount: 3,
        },
        players: [],
      }),
    );

    const { POST } = await import("@/app/api/tma/players/route");
    const response = await POST(
      new Request("http://localhost/api/tma/players", {
        method: "POST",
        body: JSON.stringify({ name: "Fallback Player", table: 3, seat: 1 }),
      }),
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.player.registrationNumber).toBe(1);
    expect(supabase.rpc).toHaveBeenCalledWith(
      "append_tournament_player",
      expect.any(Object),
    );
    expect(mocks.saveTournamentExtras).toHaveBeenCalledWith(
      {
        players: [
          expect.objectContaining({
            name: "Fallback Player",
            registrationNumber: 1,
          }),
        ],
      },
      "/tma/players",
      supabase,
    );
  });

  it("returns a full-capacity message when an admin adds a player after seats run out", async () => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        settings: {
          maxPlayersPerTable: 2,
          tablesCount: 2,
        },
        players: [
          { id: "player-1", name: "Player 1", table: 1, seat: 1, stack: 1000, status: "active" },
          { id: "player-2", name: "Player 2", table: 1, seat: 2, stack: 1000, status: "active" },
          { id: "player-3", name: "Player 3", table: 2, seat: 1, stack: 1000, status: "active" },
          { id: "player-4", name: "Player 4", table: 2, seat: 2, stack: 1000, status: "active" },
        ],
      }),
    );

    const { POST } = await import("@/app/api/tma/players/route");
    const response = await POST(
      new Request("http://localhost/api/tma/players", {
        method: "POST",
        body: JSON.stringify({ name: "Late Player", table: 1 }),
      }),
    );
    const data = await response.json();

    expect(response.status).toBe(409);
    expect(data.error).toBe(
      "За столами уже 4 игроков — свободных мест нет. Добавьте место за одним из столов",
    );
    expect(mocks.saveTournamentExtras).not.toHaveBeenCalled();
  });

  it("restores an eliminated player and shifts later finish places down", async () => {
    const supabase = createSupabaseMock();
    supabase.bountyLogRows.push({
      eliminated_id: "player-out",
      finish_place: 4,
      id: "elim-out",
      killers: [{ bountyChips: 100, id: "killer", share: 1 }],
      sheets_row_id: 4,
      sheets_sheet_name: "22/05",
    });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          {
            id: "killer",
            addons: 0,
            bountyChipsTotal: 100,
            bountyCount: 1,
            finishPlace: null,
            name: "Killer",
            rebuys: 0,
            seat: 1,
            stack: 1100,
            status: "active",
            table: 1,
          },
          {
            id: "player-out",
            addons: 0,
            bountyCount: 0,
            finishPlace: 4,
            name: "Player Out",
            rebuys: 0,
            seat: 2,
            stack: 1000,
            status: "eliminated",
            table: 1,
          },
          {
            id: "later-out",
            addons: 0,
            bountyCount: 0,
            finishPlace: 3,
            name: "Later Out",
            rebuys: 0,
            seat: 3,
            stack: 1000,
            status: "eliminated",
            table: 1,
          },
        ],
      }),
    );

    const { PATCH } = await import("@/app/api/tma/players/[id]/route");
    const response = await PATCH(
      new Request("http://localhost/api/tma/players/player-out", {
        method: "PATCH",
        body: JSON.stringify({ action: "restore_player" }),
      }),
      { params: Promise.resolve({ id: "player-out" }) },
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.player).toMatchObject({
      finishPlace: null,
      id: "player-out",
      status: "active",
    });
    expect(supabase.rpc).toHaveBeenCalledWith(
      "cancel_player_elimination",
      {
        p_tournament_id: "tournament-1",
        p_eliminated_id: "player-out",
        p_finish_place: 4,
        p_killers: [{ bountyChips: 100, id: "killer", share: 1 }],
        p_mystery_points: 0,
        p_uses_reentry: false,
        p_players_before: null,
        p_reentry_double: false,
        p_progressive: false,
        p_victim_progressive: 0,
      },
    );
    expect(supabase.bountyLogDelete).toHaveBeenCalled();
    expect(mocks.syncTournamentToSheets).toHaveBeenCalled();
  });

  // A walk-in typed by hand must still earn tonight's games and knockouts, which are
  // credited by Telegram id alone.
  it("links a hand-typed nickname to the questionnaire behind it", async () => {
    const supabase = createSupabaseMock({
      clientBotUsers: [{ display_name: "Ace High", telegram_id: 42, username: "ace" }],
    });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 1 });
    mocks.loadTournamentExtras.mockResolvedValue(mergeTournamentExtras({ players: [] }));

    const { POST } = await import("@/app/api/tma/players/route");
    const response = await POST(
      new Request("http://localhost/api/tma/players", {
        method: "POST",
        body: JSON.stringify({ name: "  ace   HIGH ", table: 1, seat: 1 }),
      }),
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.linkedTo).toEqual({ displayName: "Ace High", username: "ace" });
    expect(supabase.rpc).toHaveBeenCalledWith(
      "append_tournament_player",
      expect.objectContaining({
        p_player: expect.objectContaining({ telegramId: 42 }),
      }),
    );
  });

  it("adds an unknown walk-in without a link and says so", async () => {
    const supabase = createSupabaseMock({ clientBotUsers: [] });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 1 });
    mocks.loadTournamentExtras.mockResolvedValue(mergeTournamentExtras({ players: [] }));

    const { POST } = await import("@/app/api/tma/players/route");
    const response = await POST(
      new Request("http://localhost/api/tma/players", {
        method: "POST",
        body: JSON.stringify({ name: "Прохожий", table: 1, seat: 1 }),
      }),
    );
    const data = await response.json();

    expect(data.linkedTo).toBeNull();
    expect(supabase.rpc).toHaveBeenCalledWith(
      "append_tournament_player",
      expect.objectContaining({
        p_player: expect.not.objectContaining({ telegramId: expect.anything() }),
      }),
    );
  });

  it.each([true, false])("applies a walk-in's free re-entry only to its event (matching = %s)", async (matching) => {
    const supabase = createSupabaseMock({
      clientBotUsers: [{ id: "account-1", display_name: "Ace High", telegram_id: 42, username: "ace" }],
      eventRows: [{ id: "event-today", title: "Today's game", starts_at: new Date().toISOString(), is_published: true }],
      freeReentryEventId: matching ? "event-today" : "another-event",
    });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 1 });
    mocks.loadTournamentExtras.mockResolvedValue(mergeTournamentExtras({ players: [] }));

    const { POST } = await import("@/app/api/tma/players/route");
    const response = await POST(
      new Request("http://localhost/api/tma/players", {
        method: "POST",
        body: JSON.stringify({ name: "Ace High", table: 1, seat: 1 }),
      }),
    );

    expect(response.status).toBe(200);
    const append = supabase.rpc.mock.calls.find(([operation]) => operation === "append_tournament_player");
    expect(append?.[1].p_player.freeReentry).toBe(matching ? true : undefined);
  });

  function eliminatedRosterExtras() {
    return mergeTournamentExtras({
      settings: { reentryEnabled: true },
      players: [
        {
          id: "killer",
          addons: 0,
          bountyChipsTotal: 100,
          bountyCount: 1,
          finishPlace: null,
          name: "Killer",
          rebuys: 0,
          seat: 1,
          stack: 1100,
          status: "active",
          table: 1,
        },
        {
          id: "player-out",
          addons: 0,
          bountyCount: 0,
          finishPlace: 4,
          name: "Player Out",
          rebuys: 0,
          seat: 2,
          stack: 1000,
          status: "eliminated",
          table: 1,
        },
      ],
    });
  }

  // A player who busted before the x2 window opened comes back as a re-entry: the
  // knockout stays paid out, and the rebuy is what the bot and the sheet report.
  it("restores an eliminated player as a double re-entry, keeping the killer's bounty", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: doubleReentryLevelRows });
    supabase.bountyLogRows.push({
      eliminated_id: "player-out",
      eliminated_name: "Player Out",
      finish_place: 4,
      id: "elim-out",
      killers: [{ bountyChips: 100, id: "killer", share: 1 }],
      mystery_bounty_points: 0,
    });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(eliminatedRosterExtras());

    const { PATCH } = await import("@/app/api/tma/players/[id]/route");
    const response = await PATCH(
      new Request("http://localhost/api/tma/players/player-out", {
        method: "PATCH",
        body: JSON.stringify({ action: "restore_player", reentry: "double" }),
      }),
      { params: Promise.resolve({ id: "player-out" }) },
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.player).toMatchObject({ doubleRebuys: 1, id: "player-out", rebuys: 1, status: "active" });
    expect(supabase.rpc).toHaveBeenCalledWith(
      "record_player_elimination",
      expect.objectContaining({
        p_bounty_chip_award: 100,
        p_eliminated_id: "player-out",
        p_killers: [{ bountyChips: 100, id: "killer", share: 1 }],
        p_reentry_double: true,
        p_uses_reentry: true,
      }),
    );
    expect(supabase.bountyLogInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        eliminated_id: "player-out",
        finish_place: null,
        reentry_double: true,
        uses_reentry: true,
      }),
    );
  });

  it("refuses a double re-entry restore when the level does not allow x2", async () => {
    const supabase = createSupabaseMock();
    supabase.bountyLogRows.push({
      eliminated_id: "player-out",
      finish_place: 4,
      id: "elim-out",
      killers: [],
    });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(eliminatedRosterExtras());

    const { PATCH } = await import("@/app/api/tma/players/[id]/route");
    const response = await PATCH(
      new Request("http://localhost/api/tma/players/player-out", {
        method: "PATCH",
        body: JSON.stringify({ action: "restore_player", reentry: "double" }),
      }),
      { params: Promise.resolve({ id: "player-out" }) },
    );

    expect(response.status).toBe(409);
    // The rollback must not have run: a refused restore leaves the player eliminated.
    expect(supabase.rpc).not.toHaveBeenCalledWith("cancel_player_elimination", expect.anything());
    expect(supabase.bountyLogDelete).not.toHaveBeenCalled();
  });

  it("refuses a re-entry restore when re-entries are disabled", async () => {
    const supabase = createSupabaseMock();
    supabase.bountyLogRows.push({
      eliminated_id: "player-out",
      finish_place: 4,
      id: "elim-out",
      killers: [],
    });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        settings: { reentryEnabled: false },
        players: eliminatedRosterExtras().players,
      }),
    );

    const { PATCH } = await import("@/app/api/tma/players/[id]/route");
    const response = await PATCH(
      new Request("http://localhost/api/tma/players/player-out", {
        method: "PATCH",
        body: JSON.stringify({ action: "restore_player", reentry: "single" }),
      }),
      { params: Promise.resolve({ id: "player-out" }) },
    );

    expect(response.status).toBe(409);
    expect(supabase.rpc).not.toHaveBeenCalledWith("cancel_player_elimination", expect.anything());
  });

  it("keeps the mistaken-knockout restore free of any re-entry record", async () => {
    const supabase = createSupabaseMock({ blindLevelRows: doubleReentryLevelRows });
    supabase.bountyLogRows.push({
      eliminated_id: "player-out",
      finish_place: 4,
      id: "elim-out",
      killers: [],
    });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(eliminatedRosterExtras());

    const { PATCH } = await import("@/app/api/tma/players/[id]/route");
    const response = await PATCH(
      new Request("http://localhost/api/tma/players/player-out", {
        method: "PATCH",
        body: JSON.stringify({ action: "restore_player", reentry: "none" }),
      }),
      { params: Promise.resolve({ id: "player-out" }) },
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).not.toHaveBeenCalledWith("record_player_elimination", expect.anything());
    expect(supabase.bountyLogInsert).not.toHaveBeenCalled();
  });
});

// Two admins can open the same eliminated player from two phones. Undoing the knockout
// twice shifts every finish place behind them twice and pays the killers over again.
describe("restoring a player twice at once", () => {
  it("refuses the second admin instead of undoing the knockout again", async () => {
    const supabase = createSupabaseMock();
    supabase.bountyLogRows.push({
      id: "elim-1",
      eliminated_id: "player-1",
      finish_place: 5,
      killers: [],
      uses_reentry: false,
    });
    // The row was claimed a moment earlier, so this request has nothing to claim.
    supabase.bountyLogUpdate.mockImplementationOnce((payload: unknown) => {
      const chain = {
        eq: vi.fn(() => chain),
        select: vi.fn(async () => ({ data: [] as { id: string }[], error: null })),
        then: (resolve: (value: { data: unknown; error: null }) => unknown) =>
          resolve({ data: payload, error: null }),
      };

      return chain;
    });

    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 1 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [
          {
            id: "player-1",
            addons: 0,
            bountyCount: 0,
            finishPlace: 5,
            name: "Player Out",
            rebuys: 0,
            seat: 2,
            stack: 0,
            status: "eliminated" as const,
            table: 1,
          },
        ],
      }),
    );

    const { PATCH } = await import("@/app/api/tma/players/[id]/route");
    const response = await PATCH(
      new Request("http://localhost/api/tma/players/player-1", {
        method: "PATCH",
        body: JSON.stringify({ action: "restore_player", reentry: "none" }),
      }),
      { params: Promise.resolve({ id: "player-1" }) },
    );

    expect(response.status).toBe(409);
    expect(supabase.rpc).not.toHaveBeenCalledWith("cancel_player_elimination", expect.anything());
  });
});

describe("issuing a player addon", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ["uses the configured amount regardless of a legacy request amount", { chips: 6000 }, 8500, 200],
    ["requires a fresh confirmation after settings change", { expectedAddonChips: 6000 }, 8500, 409],
    ["refuses to issue an addon without a positive amount", {}, 0, 400],
  ] as const)("%s", async (_label, payload, addonChips, expectedStatus) => {
    const supabase = createSupabaseMock();
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({ settings: { addonChips, addonEnabled: true } }),
    );

    const { PATCH } = await import("@/app/api/tma/players/[id]/route");
    const response = await PATCH(
      new Request("http://localhost/api/tma/players/player-1", {
        method: "PATCH",
        body: JSON.stringify({ action: "add_addon", ...payload }),
      }),
      { params: Promise.resolve({ id: "player-1" }) },
    );

    expect(response.status).toBe(expectedStatus);
    if (expectedStatus === 200) {
      expect(supabase.rpc).toHaveBeenCalledWith(
        "add_tournament_player_addon",
        expect.objectContaining({ p_player_id: "player-1", p_chips: 8500 }),
      );
      expect((await response.json()).player).toMatchObject({ addonChipsTotal: 8500, stack: 9500 });
    } else {
      expect(supabase.rpc).not.toHaveBeenCalled();
    }
  });
});

// An addon ticked on the wrong player is taken back from the player card; the money tab
// is rebuilt from the roster, so the refund shows up there on the next sync.
describe("taking back a mistaken addon", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  function addonExtras(
    options: { addonEnabled?: boolean; status?: "active" | "eliminated" } = {},
  ) {
    return mergeTournamentExtras({
      settings: { addonEnabled: options.addonEnabled ?? true },
      players: [
        {
          id: "player-1",
          addons: 1,
          addonChipsTotal: 6000,
          bountyCount: 0,
          finishPlace: null,
          name: "Player 1",
          rebuys: 0,
          seat: 1,
          stack: 16000,
          status: options.status ?? "active",
          table: 1,
        },
      ],
    });
  }

  function supabaseAnsweringCancel(result: { data: unknown; error: unknown }) {
    const base = createSupabaseMock();
    return {
      ...base,
      rpc: vi.fn(async (fnName: string, args: unknown) =>
        fnName === "cancel_tournament_player_addon" ? result : base.rpc(fnName, args),
      ),
    };
  }

  const cancelledPlayer = {
    id: "player-1",
    addons: 0,
    addonChipsTotal: 0,
    name: "Player 1",
    stack: 10000,
    status: "active",
  };

  async function cancelAddon(body: Record<string, unknown>, id = "player-1") {
    const { PATCH } = await import("@/app/api/tma/players/[id]/route");
    return PATCH(
      new Request(`http://localhost/api/tma/players/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ action: "cancel_addon", ...body }),
      }),
      { params: Promise.resolve({ id }) },
    );
  }

  it("takes one addon off against the count the admin saw and resyncs the sheets", async () => {
    const supabase = supabaseAnsweringCancel({ data: cancelledPlayer, error: null });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(addonExtras());

    const response = await cancelAddon({ expectedAddons: 1 });
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.player).toEqual(cancelledPlayer);
    expect(supabase.rpc).toHaveBeenCalledWith("cancel_tournament_player_addon", {
      p_tournament_id: "tournament-1",
      p_player_id: "player-1",
      p_expected_addons: 1,
    });
    expect(mocks.syncTournamentToSheets).toHaveBeenCalledWith(supabase, "tournament-1");
  });

  it("takes an addon back from a player who is already out", async () => {
    const supabase = supabaseAnsweringCancel({
      data: { ...cancelledPlayer, status: "eliminated" },
      error: null,
    });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(addonExtras({ status: "eliminated" }));

    const response = await cancelAddon({ expectedAddons: 1 });

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith("cancel_tournament_player_addon", expect.anything());
  });

  it("refuses when addons are switched off in the settings", async () => {
    const supabase = supabaseAnsweringCancel({ data: cancelledPlayer, error: null });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(addonExtras({ addonEnabled: false }));

    const response = await cancelAddon({ expectedAddons: 1 });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Addons disabled" });
    expect(supabase.rpc).not.toHaveBeenCalledWith("cancel_tournament_player_addon", expect.anything());
    expect(mocks.syncTournamentToSheets).not.toHaveBeenCalled();
  });

  it.each([undefined, 0, 1.5])(
    "refuses a request whose addon count is %s",
    async (expectedAddons) => {
      const supabase = supabaseAnsweringCancel({ data: cancelledPlayer, error: null });
      mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
      mocks.loadTournamentExtras.mockResolvedValue(addonExtras());

      const response = await cancelAddon({ expectedAddons });

      expect(response.status).toBe(400);
      expect(supabase.rpc).not.toHaveBeenCalledWith("cancel_tournament_player_addon", expect.anything());
    },
  );

  it("says the addon is already gone when the count on screen is stale", async () => {
    const supabase = supabaseAnsweringCancel({ data: null, error: null });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(addonExtras());

    const response = await cancelAddon({ expectedAddons: 1 });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Addon already cancelled" });
    expect(mocks.syncTournamentToSheets).not.toHaveBeenCalled();
  });

  it("says the player is not found when they are not on the roster", async () => {
    const supabase = supabaseAnsweringCancel({ data: null, error: null });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(addonExtras());

    const response = await cancelAddon({ expectedAddons: 1 }, "ghost");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Player not found" });
  });

  it("names the migration while the function is not in the database yet", async () => {
    const supabase = supabaseAnsweringCancel({
      data: null,
      error: {
        code: "PGRST202",
        message: "Could not find the function public.cancel_tournament_player_addon",
      },
    });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 42 });
    mocks.loadTournamentExtras.mockResolvedValue(addonExtras());

    const response = await cancelAddon({ expectedAddons: 1 });

    expect(response.status).toBe(500);
    expect((await response.json()).error).toContain("202609110001");
    expect(mocks.syncTournamentToSheets).not.toHaveBeenCalled();
  });
});
