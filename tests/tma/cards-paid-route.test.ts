import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TournamentPlayer } from "@/lib/timer/types";
import { mergeTournamentExtras } from "@/lib/tournament-extras-shared";

const mocks = vi.hoisted(() => ({
  findEligiblePassPlayerIds: vi.fn(async () => new Set<string>()),
  loadTournamentExtras: vi.fn(),
  recordTournamentPlayerPassPayment: vi.fn(),
  requireTmaAuth: vi.fn(),
  resolvePlayerPassAccountId: vi.fn(),
  resolveTournamentPassEvent: vi.fn(async () => ({ eventId: "event-1", freePassExcluded: false })),
  syncFinanceSheetForTournament: vi.fn(),
  syncFreeEntryBalanceSheet: vi.fn(),
}));

vi.mock("@/lib/tma/require-auth", () => ({ requireTmaAuth: mocks.requireTmaAuth }));
vi.mock("@/lib/google-sheets", () => ({
  syncFinanceSheetForTournament: mocks.syncFinanceSheetForTournament,
  syncFreeEntryBalanceSheet: mocks.syncFreeEntryBalanceSheet,
}));
vi.mock("@/lib/tournament-extras", () => ({
  loadTournamentExtras: mocks.loadTournamentExtras,
}));
vi.mock("@/lib/free-entries/payment-pass", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/free-entries/payment-pass")>();
  return {
    ...actual,
    findEligiblePassPlayerIds: mocks.findEligiblePassPlayerIds,
    recordTournamentPlayerPassPayment: mocks.recordTournamentPlayerPassPayment,
    resolvePlayerPassAccountId: mocks.resolvePlayerPassAccountId,
    resolveTournamentPassEvent: mocks.resolveTournamentPassEvent,
  };
});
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

describe("spending and refunding a free pass at payment", () => {
  const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveTournamentPassEvent.mockResolvedValue({
      eventId: "event-1",
      freePassExcluded: false,
    });
    mocks.resolvePlayerPassAccountId.mockResolvedValue(ACCOUNT_ID);
    mocks.findEligiblePassPlayerIds.mockResolvedValue(new Set<string>());
  });

  it("spends a free pass and marks a 0 ₽ bill paid without requiring a payment method", async () => {
    const unpaid = player({ accountId: ACCOUNT_ID, statusGames: 3 });
    const updated = player({
      accountId: ACCOUNT_ID,
      freePass: "regular",
      freePassAtPayment: true,
      paid: true,
      paidAt: "2026-10-10T19:00:00.000Z",
      paymentMethod: null,
      statusGames: 3,
    });
    mocks.loadTournamentExtras.mockResolvedValue(mergeTournamentExtras({ players: [unpaid] }));
    mocks.recordTournamentPlayerPassPayment.mockResolvedValue(updated);
    const supabase = supabaseMock({ data: null, error: null });
    mocks.requireTmaAuth.mockResolvedValue({ error: null, supabase });

    const response = await POST(
      request({ cardCode: "A12", paid: true, paymentMethod: null, spendPass: true }),
    );

    expect(response.status).toBe(200);
    expect(mocks.recordTournamentPlayerPassPayment).toHaveBeenCalledWith(supabase, {
      accountId: ACCOUNT_ID,
      eventId: "event-1",
      paid: true,
      paymentMethod: null,
      playerId: "player-1",
      settling: false,
      spendPass: true,
      tournamentId: "tournament-1",
    });
    expect(mocks.syncFinanceSheetForTournament).toHaveBeenCalledWith(supabase, "tournament-1");
    expect(mocks.syncFreeEntryBalanceSheet).toHaveBeenCalledWith(supabase);
    expect(await response.json()).toMatchObject({
      session: {
        charge: { ticket: { free: true, sum: 0 }, total: 0 },
        freePass: true,
        paid: true,
        paymentMethod: null,
      },
    });
  });

  it("requires a payment method when re-entries remain after spending the pass", async () => {
    const withRebuy = player({ accountId: ACCOUNT_ID, rebuys: 1, statusGames: 3 });
    mocks.loadTournamentExtras.mockResolvedValue(mergeTournamentExtras({ players: [withRebuy] }));
    const supabase = supabaseMock({ data: null, error: null });
    mocks.requireTmaAuth.mockResolvedValue({ error: null, supabase });

    const rejected = await POST(
      request({ cardCode: "A12", paid: true, paymentMethod: null, spendPass: true }),
    );
    expect(rejected.status).toBe(400);
    expect(mocks.recordTournamentPlayerPassPayment).not.toHaveBeenCalled();

    mocks.recordTournamentPlayerPassPayment.mockResolvedValue({
      ...withRebuy,
      freePass: "regular",
      freePassAtPayment: true,
      paid: true,
      paymentMethod: "card",
    });
    const accepted = await POST(
      request({ cardCode: "A12", paid: true, paymentMethod: "card", spendPass: true }),
    );
    expect(accepted.status).toBe(200);
    expect(mocks.recordTournamentPlayerPassPayment).toHaveBeenCalledWith(
      supabase,
      expect.objectContaining({ paymentMethod: "card", spendPass: true }),
    );
  });

  it("refuses pass spending when the event forbids passes or when no pass remains", async () => {
    const unpaid = player({ accountId: ACCOUNT_ID, statusGames: 3 });
    mocks.loadTournamentExtras.mockResolvedValue(mergeTournamentExtras({ players: [unpaid] }));
    const supabase = supabaseMock({ data: null, error: null });
    mocks.requireTmaAuth.mockResolvedValue({ error: null, supabase });

    mocks.resolveTournamentPassEvent.mockResolvedValueOnce({
      eventId: "event-1",
      freePassExcluded: true,
    });
    const excludedRes = await POST(
      request({ cardCode: "A12", paid: true, paymentMethod: null, spendPass: true }),
    );
    expect(excludedRes.status).toBe(409);

    const { PassAtPaymentConflictError } = await import("@/lib/free-entries/payment-pass");
    mocks.recordTournamentPlayerPassPayment.mockRejectedValueOnce(
      new PassAtPaymentConflictError("no_free_pass", "У игрока больше нет свободной проходки"),
    );
    const emptyRes = await POST(
      request({ cardCode: "A12", paid: true, paymentMethod: null, spendPass: true }),
    );
    expect(emptyRes.status).toBe(409);
    expect(await emptyRes.json()).toMatchObject({ code: "no_free_pass" });
  });

  it("refunds a pass spent at payment when payment is undone, but keeps a pass spent at seating", async () => {
    const paidByCashierPass = player({
      accountId: ACCOUNT_ID,
      freePass: "regular",
      freePassAtPayment: true,
      paid: true,
      paymentMethod: null,
      statusGames: 3,
    });
    const refunded = player({
      accountId: ACCOUNT_ID,
      freePass: null,
      paid: false,
      paymentMethod: null,
      statusGames: 3,
    });
    mocks.loadTournamentExtras.mockResolvedValueOnce(
      mergeTournamentExtras({ players: [paidByCashierPass] }),
    );
    mocks.recordTournamentPlayerPassPayment.mockResolvedValueOnce(refunded);
    mocks.findEligiblePassPlayerIds.mockResolvedValueOnce(new Set(["player-1"]));
    const supabase = supabaseMock({ data: null, error: null });
    mocks.requireTmaAuth.mockResolvedValue({ error: null, supabase });

    const undoRes = await POST(request({ playerId: "player-1", paid: false }));
    expect(undoRes.status).toBe(200);
    expect(mocks.recordTournamentPlayerPassPayment).toHaveBeenCalledWith(
      supabase,
      expect.objectContaining({ paid: false, refundPass: true }),
    );
    expect(await undoRes.json()).toMatchObject({
      session: {
        canSpendFreePass: true,
        charge: { ticket: { free: false, sum: 1250 }, total: 1250 },
        freePass: false,
        paid: false,
      },
    });

    // A pass used at seating (no `freePassAtPayment`) stays intact when unmarking a rebuy payment.
    const seatedWithPass = player({
      accountId: ACCOUNT_ID,
      freePass: "regular",
      paid: true,
      paymentMethod: "transfer",
      rebuys: 1,
      statusGames: 3,
    });
    mocks.loadTournamentExtras.mockResolvedValueOnce(
      mergeTournamentExtras({ players: [seatedWithPass] }),
    );
    const normalSupabase = supabaseMock({
      data: { ...seatedWithPass, paid: false, paymentMethod: null },
      error: null,
    });
    mocks.requireTmaAuth.mockResolvedValue({ error: null, supabase: normalSupabase });

    const normalUndo = await POST(request({ playerId: "player-1", paid: false }));
    expect(normalUndo.status).toBe(200);
    expect(normalSupabase.rpc).toHaveBeenCalledWith(
      "record_tournament_player_payment",
      expect.objectContaining({ p_paid: false }),
    );
  });
});
