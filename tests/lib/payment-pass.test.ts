import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { getFinancePrices } from "@/lib/finance/player-charge";
import {
  findEligiblePassPlayerIds,
  isTicketEligibleForPassAtPayment,
  PassAtPaymentConflictError,
  recordTournamentPlayerPassPayment,
} from "@/lib/free-entries/payment-pass";
import type { TournamentPlayer } from "@/lib/timer/types";

const PRICES = getFinancePrices({
  addonPrice: 500,
  buyIn: 1500,
  doubleRebuyPrice: 2500,
  duoBuyIn: 2400,
  rebuyPrice: 1500,
});

function makePlayer(overrides: Partial<TournamentPlayer> = {}): TournamentPlayer {
  return {
    accountId: "11111111-1111-4111-8111-111111111111",
    addons: 0,
    bountyCount: 0,
    cardCode: "MJ-001",
    finishPlace: null,
    id: "player-1",
    name: "Игрок",
    rebuys: 0,
    seat: 1,
    stack: 20000,
    status: "active",
    statusGames: 5,
    table: 1,
    ...overrides,
  };
}

describe("isTicketEligibleForPassAtPayment", () => {
  it("accepts an unpaid regular paid entry ticket", () => {
    expect(isTicketEligibleForPassAtPayment(makePlayer(), PRICES)).toBe(true);
    expect(isTicketEligibleForPassAtPayment(makePlayer({ rebuys: 2 }), PRICES)).toBe(true);
  });

  it("rejects already paid or already pass-covered entries", () => {
    expect(isTicketEligibleForPassAtPayment(makePlayer({ paid: true }), PRICES)).toBe(false);
    expect(isTicketEligibleForPassAtPayment(makePlayer({ freePass: "regular" }), PRICES)).toBe(
      false,
    );
  });

  it("rejects games with freePassExcluded, 1+1 duo tickets, 50% discounts, and fixed overrides", () => {
    expect(
      isTicketEligibleForPassAtPayment(makePlayer(), PRICES, { freePassExcluded: true }),
    ).toBe(false);
    expect(isTicketEligibleForPassAtPayment(makePlayer({ duoTicket: true }), PRICES)).toBe(false);
    expect(isTicketEligibleForPassAtPayment(makePlayer({ entryDiscount: 50 }), PRICES)).toBe(
      false,
    );
    expect(
      isTicketEligibleForPassAtPayment(makePlayer({ entryPriceOverride: 1000 }), PRICES),
    ).toBe(false);
  });

  it("rejects entries that are already free (first game, promo waiver, freeroll, venue owner)", () => {
    expect(isTicketEligibleForPassAtPayment(makePlayer({ statusGames: 0 }), PRICES)).toBe(false);
    expect(isTicketEligibleForPassAtPayment(makePlayer({ entryWaived: true }), PRICES)).toBe(
      false,
    );
    expect(
      isTicketEligibleForPassAtPayment(makePlayer(), getFinancePrices({ buyIn: 0 })),
    ).toBe(false);
    expect(isTicketEligibleForPassAtPayment(makePlayer({ name: "киберпсих" }), PRICES)).toBe(
      false,
    );
  });
});

describe("findEligiblePassPlayerIds", () => {
  const NOW = new Date("2026-10-10T18:00:00.000Z");

  function mockPassDb({
    accounts,
    holds = [],
  }: {
    accounts: Array<{
      free_entries: number;
      gender?: string | null;
      id: string;
      nickname_key?: string | null;
      profile_submitted_at?: string | null;
      telegram_id?: number | null;
    }>;
    holds?: Array<{
      event: {
        buy_in: number;
        free_entry_for_women?: boolean;
        free_pass_excluded?: boolean;
        id: string;
        late_entry_until?: string | null;
        starts_at: string;
        title: string;
      };
      user_id: string;
    }>;
  }) {
    return {
      from: vi.fn((table: string) => {
        if (table === "client_bot_users") {
          return {
            select: vi.fn(() => ({
              in: vi.fn((column: string, values: unknown[]) => {
                const filtered = accounts.filter((acc) =>
                  values.includes((acc as Record<string, unknown>)[column]),
                );
                const result = Promise.resolve({ data: filtered, error: null });
                return Object.assign(result, {
                  not: vi.fn(async () => ({
                    data: filtered.filter((acc) => acc.profile_submitted_at != null),
                    error: null,
                  })),
                });
              }),
            })),
          };
        }

        if (table === "event_signups") {
          return {
            select: vi.fn(() => ({
              in: vi.fn((_col: string, userIds: string[]) => ({
                in: vi.fn(() => ({
                  eq: vi.fn(async () => ({
                    data: holds
                      .filter((h) => userIds.includes(h.user_id))
                      .map((h) => ({
                        tournament_events: h.event,
                        use_pass: "regular",
                        user_id: h.user_id,
                      })),
                    error: null,
                  })),
                })),
              })),
            })),
          };
        }

        throw new Error(`Unexpected table ${table}`);
      }),
    } as unknown as SupabaseClient;
  }

  it("includes only players with at least one unreserved free pass", async () => {
    const accFree = "11111111-1111-4111-8111-111111111111";
    const accHeld = "22222222-2222-4222-8222-222222222222";
    const accTwo = "33333333-3333-4333-8333-333333333333";

    const supabase = mockPassDb({
      accounts: [
        { free_entries: 1, id: accFree },
        { free_entries: 1, id: accHeld },
        { free_entries: 2, id: accTwo },
      ],
      holds: [
        {
          event: {
            buy_in: 1500,
            id: "event-sunday",
            starts_at: "2026-10-12T16:00:00.000Z",
            title: "Sunday Deepstack",
          },
          user_id: accHeld,
        },
        {
          event: {
            buy_in: 1500,
            id: "event-sunday",
            starts_at: "2026-10-12T16:00:00.000Z",
            title: "Sunday Deepstack",
          },
          user_id: accTwo,
        },
      ],
    });

    const eligible = await findEligiblePassPlayerIds(supabase, {
      eventId: "event-tonight",
      freePassExcluded: false,
      now: NOW,
      players: [
        makePlayer({ accountId: accFree, id: "p-free" }),
        makePlayer({ accountId: accHeld, id: "p-held" }),
        makePlayer({ accountId: accTwo, id: "p-two" }),
      ],
      prices: PRICES,
    });

    expect([...eligible]).toEqual(["p-free", "p-two"]);
  });

  it("ignores a hold placed on tonight's own event and matches walk-ins by telegram or nickname", async () => {
    const accTonight = "11111111-1111-4111-8111-111111111111";
    const accTg = "44444444-4444-4444-8444-444444444444";
    const accNick = "55555555-5555-4555-8555-555555555555";

    const supabase = mockPassDb({
      accounts: [
        { free_entries: 1, id: accTonight },
        { free_entries: 1, id: accTg, telegram_id: 777001 },
        {
          free_entries: 1,
          id: accNick,
          nickname_key: "валет",
          profile_submitted_at: "2026-09-01T10:00:00.000Z",
        },
      ],
      holds: [
        {
          event: {
            buy_in: 1500,
            id: "event-tonight",
            starts_at: "2026-10-10T16:00:00.000Z",
            title: "Tonight",
          },
          user_id: accTonight,
        },
      ],
    });

    const eligible = await findEligiblePassPlayerIds(supabase, {
      eventId: "event-tonight",
      freePassExcluded: false,
      now: NOW,
      players: [
        makePlayer({ accountId: accTonight, id: "p-tonight" }),
        makePlayer({ accountId: null, id: "p-tg", telegramId: 777001 }),
        makePlayer({ accountId: null, id: "p-nick", name: "Валет", telegramId: null }),
      ],
      prices: PRICES,
    });

    expect([...eligible]).toEqual(["p-tonight", "p-tg", "p-nick"]);
  });
});

describe("recordTournamentPlayerPassPayment", () => {
  it("delegates to record_tournament_player_pass_payment RPC and maps conflict errors", async () => {
    const updated = makePlayer({
      freePass: "regular",
      freePassAtPayment: true,
      paid: true,
      paymentMethod: null,
    });
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: updated, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { code: "PT409", message: "No free pass available" },
      });

    const supabase = { rpc } as unknown as SupabaseClient;

    const saved = await recordTournamentPlayerPassPayment(supabase, {
      accountId: "11111111-1111-4111-8111-111111111111",
      eventId: "event-1",
      paid: true,
      paymentMethod: null,
      playerId: "player-1",
      settling: false,
      spendPass: true,
      tournamentId: "tournament-1",
    });

    expect(saved).toEqual(updated);
    expect(rpc).toHaveBeenCalledWith("record_tournament_player_pass_payment", {
      p_account_id: "11111111-1111-4111-8111-111111111111",
      p_event_id: "event-1",
      p_paid: true,
      p_payment_method: null,
      p_player_id: "player-1",
      p_refund_pass: false,
      p_settling: false,
      p_spend_pass: true,
      p_tournament_id: "tournament-1",
    });

    await expect(
      recordTournamentPlayerPassPayment(supabase, {
        accountId: "11111111-1111-4111-8111-111111111111",
        eventId: "event-1",
        paid: true,
        paymentMethod: null,
        playerId: "player-1",
        settling: false,
        spendPass: true,
        tournamentId: "tournament-1",
      }),
    ).rejects.toBeInstanceOf(PassAtPaymentConflictError);
  });
});
