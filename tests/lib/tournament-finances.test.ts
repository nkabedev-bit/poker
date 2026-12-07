import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildTournamentFinanceRows,
  saveTournamentFinances,
  updateTournamentFinancePayment,
} from "@/lib/finance/finances-store";
import type { FinancePrices } from "@/lib/finance/player-charge";
import type { TournamentPlayer } from "@/lib/timer/types";

const PRICES: FinancePrices = {
  addonPrice: 1000,
  buyIn: 1500,
  doubleRebuyPrice: 2500,
  duoBuyIn: 2400,
  rebuyPrice: 1500,
};

const BASE_CONTEXT = {
  eventId: "event-1",
  gameStartedAt: "2026-12-07T16:00:00.000Z",
  gameTitle: "ONE SHOT KNOCKOUT",
  prices: PRICES,
  tournamentId: "tournament-1",
};

function makePlayer(overrides: Partial<TournamentPlayer> = {}): TournamentPlayer {
  return {
    accountId: "acc-1",
    addons: 0,
    bountyCount: 0,
    finishPlace: null,
    id: crypto.randomUUID(),
    name: "Алексей",
    rebuys: 0,
    seat: 1,
    stack: 10000,
    status: "active",
    statusGames: 5,
    table: 1,
    ...overrides,
  };
}

describe("buildTournamentFinanceRows", () => {
  it("builds regular ticket with reentries, double reentries, addons, and paid status", () => {
    const [row] = buildTournamentFinanceRows({
      ...BASE_CONTEXT,
      players: [
        makePlayer({
          name: "Алексей",
          rebuys: 3, // 2 regular + 1 double
          doubleRebuys: 1,
          addons: 2,
          paid: true,
          paymentMethod: "card",
          paidAt: "2026-12-07T19:30:00.000Z",
        }),
      ],
    });

    expect(row).toEqual({
      tournament_id: "tournament-1",
      event_id: "event-1",
      game_started_at: "2026-12-07T16:00:00.000Z",
      game_title: "ONE SHOT KNOCKOUT",
      account_id: "acc-1",
      player_name: "Алексей",
      ticket_type: "regular",
      free_entry: false,
      free_reason: null,
      tier: null,
      ticket_sum: 1500,
      reentries_count: 2,
      reentries_sum: 3000,
      double_reentries_count: 1,
      double_reentries_sum: 2500,
      addons_count: 2,
      addons_sum: 2000,
      total_sum: 9000,
      paid: true,
      payment_method: "card",
      paid_at: "2026-12-07T19:30:00.000Z",
    });
  });

  it("handles duo ticket pricing and ticket_type", () => {
    const [row] = buildTournamentFinanceRows({
      ...BASE_CONTEXT,
      players: [makePlayer({ duoTicket: true, paid: true, paymentMethod: "transfer" })],
    });

    expect(row).toMatchObject({
      ticket_type: "duo",
      free_entry: false,
      free_reason: null,
      ticket_sum: 1200,
      total_sum: 1200,
      paid: true,
      payment_method: "transfer",
    });
  });

  it("handles 50% entry discount", () => {
    const [row] = buildTournamentFinanceRows({
      ...BASE_CONTEXT,
      players: [makePlayer({ entryDiscount: 50, paid: true, paymentMethod: "cash" })],
    });

    expect(row).toMatchObject({
      ticket_type: "discount50",
      free_entry: false,
      free_reason: null,
      ticket_sum: 750,
      total_sum: 750,
      paid: true,
      payment_method: "cash",
    });
  });

  it("handles free entries: freePass, first game, waived, and venue owner", () => {
    const rows = buildTournamentFinanceRows({
      ...BASE_CONTEXT,
      players: [
        makePlayer({ name: "Проходка", freePass: "regular", rebuys: 1 }),
        makePlayer({ name: "Новичок", statusGames: 0, addons: 1 }),
        makePlayer({ name: "Акция", entryWaived: true }),
        makePlayer({ name: "  КиберПсих  ", rebuys: 2, doubleRebuys: 1, addons: 1 }),
      ],
    });

    expect(rows[0]).toMatchObject({
      player_name: "Проходка",
      ticket_type: "free",
      free_entry: true,
      free_reason: "free_pass",
      ticket_sum: 0,
      reentries_count: 1,
      reentries_sum: 1500,
      total_sum: 1500,
    });

    expect(rows[1]).toMatchObject({
      player_name: "Новичок",
      ticket_type: "free",
      free_entry: true,
      free_reason: "first_game",
      ticket_sum: 0,
      addons_count: 1,
      addons_sum: 1000,
      total_sum: 1000,
    });

    expect(rows[2]).toMatchObject({
      player_name: "Акция",
      ticket_type: "free",
      free_entry: true,
      free_reason: "waived",
      ticket_sum: 0,
      total_sum: 0,
    });

    expect(rows[3]).toMatchObject({
      player_name: "КиберПсих",
      free_entry: true,
      free_reason: "owner",
      ticket_sum: 0,
      reentries_count: 1,
      reentries_sum: 0,
      double_reentries_count: 1,
      double_reentries_sum: 0,
      addons_count: 1,
      addons_sum: 0,
      total_sum: 0,
    });
  });

  it("clears payment_method and paid_at when player is unpaid", () => {
    const [row] = buildTournamentFinanceRows({
      ...BASE_CONTEXT,
      players: [
        makePlayer({
          paid: false,
          paymentMethod: "cash",
          paidAt: "2026-12-07T19:00:00.000Z",
        }),
      ],
    });

    expect(row).toMatchObject({
      paid: false,
      payment_method: null,
      paid_at: null,
    });
  });

  it("deduplicates players with the same trimmed name, keeping the last row", () => {
    const rows = buildTournamentFinanceRows({
      ...BASE_CONTEXT,
      players: [
        makePlayer({ name: "Иван", rebuys: 0, paid: false }),
        makePlayer({ name: " Иван ", rebuys: 2, paid: true, paymentMethod: "transfer" }),
        makePlayer({ name: "   ", paid: false }),
      ],
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      player_name: "Иван",
      reentries_count: 2,
      paid: true,
      payment_method: "transfer",
    });
    expect(rows[1]).toMatchObject({
      player_name: "Без имени",
    });
  });
});

describe("saveTournamentFinances and updateTournamentFinancePayment", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("upserts rows with game_started_at,player_name conflict target", async () => {
    const upsert = vi.fn(async () => ({ error: null }));
    const supabase = { from: vi.fn(() => ({ upsert })) } as never;

    const result = await saveTournamentFinances({
      supabase,
      extras: { settings: PRICES },
      players: [makePlayer({ name: "Вера", paid: true, paymentMethod: "card" })],
      startedAt: new Date("2026-12-07T16:00:00.000Z"),
      title: "Evening Game",
      tournamentId: "tournament-1",
      eventId: null,
    });

    expect(result).toEqual({ saved: 1 });
    expect(upsert).toHaveBeenCalledWith(
      [expect.objectContaining({ player_name: "Вера", paid: true, payment_method: "card" })],
      { onConflict: "game_started_at,player_name" },
    );
  });

  it.each([
    { code: "42P01", message: 'relation "public.tournament_finances" does not exist' },
    { code: "PGRST205", message: "Could not find the table 'public.tournament_finances' in the schema cache" },
    { message: "table tournament_finances not found" },
  ])("returns { saved: 0 } and warns when table is missing ($code)", async (missingError) => {
    const upsert = vi.fn(async () => ({ error: missingError }));
    const supabase = { from: vi.fn(() => ({ upsert })) } as never;

    const result = await saveTournamentFinances({
      supabase,
      extras: { settings: PRICES },
      players: [makePlayer({ name: "Вера" })],
      startedAt: "2026-12-07T16:00:00.000Z",
      title: "Evening Game",
      tournamentId: "tournament-1",
      eventId: null,
    });

    expect(result).toEqual({ saved: 0 });
    expect(console.warn).toHaveBeenCalled();
  });

  it("rethrows non-missing-table errors on save", async () => {
    const dbError = { code: "23514", message: 'new row for relation "tournament_finances" violates check constraint' };
    const upsert = vi.fn(async () => ({ error: dbError }));
    const supabase = { from: vi.fn(() => ({ upsert })) } as never;

    await expect(
      saveTournamentFinances({
        supabase,
        extras: { settings: PRICES },
        players: [makePlayer({ name: "Вера" })],
        startedAt: "2026-12-07T16:00:00.000Z",
        title: "Evening Game",
        tournamentId: "tournament-1",
        eventId: null,
      }),
    ).rejects.toEqual(dbError);
  });

  it("updates payment status and ignores missing table errors", async () => {
    const eqPlayer = vi.fn(async () => ({
      error: { code: "PGRST205", message: "Could not find the table 'public.tournament_finances'" },
    }));
    const eqStarted = vi.fn(() => ({ eq: eqPlayer }));
    const update = vi.fn(() => ({ eq: eqStarted }));
    const supabase = { from: vi.fn(() => ({ update })) } as never;

    await expect(
      updateTournamentFinancePayment({
        supabase,
        gameStartedAt: "2026-12-07T16:00:00.000Z",
        player: { name: " Вера ", paidAt: "2026-12-07T20:00:00.000Z", paymentMethod: "cash" },
        paid: true,
        paymentMethod: "cash",
        paidAt: "2026-12-07T20:00:00.000Z",
      }),
    ).resolves.toBeUndefined();

    expect(update).toHaveBeenCalledWith({
      paid: true,
      payment_method: "cash",
      paid_at: "2026-12-07T20:00:00.000Z",
    });
    expect(eqStarted).toHaveBeenCalledWith("game_started_at", "2026-12-07T16:00:00.000Z");
    expect(eqPlayer).toHaveBeenCalledWith("player_name", "Вера");
  });
});
