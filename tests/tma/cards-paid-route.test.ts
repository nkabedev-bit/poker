import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TournamentPlayer } from "@/lib/timer/types";
import { mergeTournamentExtras } from "@/lib/tournament-extras-shared";

const mocks = vi.hoisted(() => ({
  loadTournamentExtras: vi.fn(),
  requireTmaAuth: vi.fn(),
  syncFinanceSheetForTournament: vi.fn(),
}));

vi.mock("@/lib/tma/require-auth", () => ({ requireTmaAuth: mocks.requireTmaAuth }));
vi.mock("@/lib/google-sheets", () => ({
  syncFinanceSheetForTournament: mocks.syncFinanceSheetForTournament,
}));
vi.mock("@/lib/tournament-extras", () => ({
  loadTournamentExtras: mocks.loadTournamentExtras,
}));
vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => Response.json(body, init),
  },
  after: (fn: () => void) => {
    fn();
  },
}));

const { POST } = await import("@/app/api/tma/cards/paid/route");

function player(overrides: Partial<TournamentPlayer> = {}): TournamentPlayer {
  return {
    addons: 0,
    bountyCount: 0,
    cardCode: "A12",
    finishPlace: null,
    id: "player-1",
    name: "TitAn",
    rebuys: 0,
    seat: 1,
    stack: 20000,
    status: "active",
    table: 1,
    ...overrides,
  };
}

function supabaseMock(rpc: { data: unknown; error: unknown }) {
  return {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        limit: vi.fn(() => ({
          single: vi.fn(async () => ({ data: { id: "tournament-1" }, error: null })),
        })),
      })),
    })),
    rpc: vi.fn(async () => rpc),
  };
}

function request(body: unknown) {
  return new Request("http://localhost/api/tma/cards/paid", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

describe("POST /api/tma/cards/paid", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({ players: [player()] }),
    );
  });

  it("writes the tick through to the money tab", async () => {
    const supabase = supabaseMock({ data: player({ paid: true, paymentMethod: "transfer" }), error: null });
    mocks.requireTmaAuth.mockResolvedValue({ error: null, supabase });

    const response = await POST(request({ cardCode: "A12", paid: true, paymentMethod: "transfer" }));

    expect(response.status).toBe(200);
    expect(mocks.syncFinanceSheetForTournament).toHaveBeenCalledWith(supabase, "tournament-1");
    expect(await response.json()).toMatchObject({ session: { paid: true, paymentMethod: "transfer" } });
    expect(supabase.rpc).toHaveBeenCalledWith("record_tournament_player_payment", {
      p_paid: true,
      p_payment_method: "transfer",
      p_player_id: "player-1",
      p_settling: false,
      p_tournament_id: "tournament-1",
    });
  });

  // The sheet is written after the answer is sent, and the desk has a queue: a broken
  // spreadsheet must not turn a saved payment into an error.
  it("still confirms the payment when the sheet cannot be written", async () => {
    const supabase = supabaseMock({ data: player({ paid: true, paymentMethod: "transfer" }), error: null });
    mocks.requireTmaAuth.mockResolvedValue({ error: null, supabase });
    mocks.syncFinanceSheetForTournament.mockRejectedValue(new Error("no access"));

    const response = await POST(request({ cardCode: "A12", paid: true, paymentMethod: "transfer" }));

    expect(response.status).toBe(200);
  });

  it.each([undefined, "unknown"])("rejects a payment with method %s", async (paymentMethod) => {
    const supabase = supabaseMock({ data: null, error: null });
    mocks.requireTmaAuth.mockResolvedValue({ error: null, supabase });

    const response = await POST(request({ cardCode: "A12", paid: true, paymentMethod }));

    expect(response.status).toBe(400);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("leaves the sheet alone when the payment was not saved", async () => {
    const supabase = supabaseMock({ data: null, error: { code: "PGRST202", message: "record_tournament_player_payment" } });
    mocks.requireTmaAuth.mockResolvedValue({ error: null, supabase });

    const response = await POST(request({ cardCode: "A12", paid: true, paymentMethod: "transfer" }));

    expect(response.status).toBe(500);
    expect(mocks.syncFinanceSheetForTournament).not.toHaveBeenCalled();
  });
});

// After the tournament the room is empty and the desk settles from a copy of the roster.
// Writing that copy back whole meant two ticks in a row undid each other: the player the
// first one marked paid was a debtor again a second later.
describe("settling up after the tournament", () => {
  const settled = player({ id: "player-9", name: "Late", paid: false });
  const CLOSES_AT = "2026-09-08T23:00:00.000Z";

  beforeEach(() => {
    vi.clearAllMocks();
    // The desk only settles while the window is open, so the clock is held inside it.
    // Without this the test passed until the date in `CLOSES_AT` went by and then failed
    // every day after, on a calendar rather than on anything the code did.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-08T20:00:00.000Z"));
    mocks.loadTournamentExtras.mockResolvedValue(
      mergeTournamentExtras({
        players: [],
        settling: { closesAt: CLOSES_AT, players: [settled] },
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("patches one player in the copy instead of writing the copy back", async () => {
    const supabase = supabaseMock({ data: { ...settled, paid: true, paymentMethod: "cash" }, error: null });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 1 });

    const response = await POST(request({ playerId: "player-9", paid: true, paymentMethod: "cash" }));

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith("record_tournament_player_payment", {
      p_paid: true,
      p_payment_method: "cash",
      p_player_id: "player-9",
      p_settling: true,
      p_tournament_id: "tournament-1",
    });
  });

  it("clears the payment method when the mark is undone", async () => {
    const supabase = supabaseMock({ data: settled, error: null });
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 1 });

    const response = await POST(request({ playerId: "player-9", paid: false }));

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith("record_tournament_player_payment", {
      p_paid: false,
      p_payment_method: null,
      p_player_id: "player-9",
      p_settling: true,
      p_tournament_id: "tournament-1",
    });
    expect(await response.json()).toMatchObject({ session: { paid: false, paymentMethod: null } });
  });
});
