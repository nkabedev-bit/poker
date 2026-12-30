import { describe, expect, it } from "vitest";
import {
  computeWeeklyCapExhaustion,
  computeWheelBalanceSegments,
  prizeCategory,
  spinGrantBreakdown,
  wheelFulfillmentSummary,
  wheelWeekStart,
} from "@/lib/analytics/wheel-insights";
import type { Draw } from "@/lib/analytics/report";
import type { WheelPlayerBalance } from "@/lib/analytics/wheel-balances";

const p1 = "00000000-0000-4000-8000-000000000001";
const p2 = "00000000-0000-4000-8000-000000000002";
const p3 = "00000000-0000-4000-8000-000000000003";

describe("Wheel insights", () => {
  it("categorizes material, non-material, repeat and joke outcomes", () => {
    expect(prizeCategory("pass")).toBe("material");
    expect(prizeCategory("hoodie")).toBe("material");
    expect(prizeCategory("track")).toBe("non_material");
    expect(prizeCategory("plate")).toBe("non_material");
    expect(prizeCategory("repeat")).toBe("repeat");
    expect(prizeCategory("joke")).toBe("joke");
  });

  it("aligns wheel weeks to Monday 12:00 MSK (09:00 UTC)", () => {
    expect(wheelWeekStart("2026-12-07T12:00:00+03:00")).toBe("2026-12-07T09:00:00.000Z");
    expect(wheelWeekStart("2026-12-14T11:59:59+03:00")).toBe("2026-12-07T09:00:00.000Z");
    expect(wheelWeekStart("2026-12-14T12:00:00+03:00")).toBe("2026-12-14T09:00:00.000Z");
  });

  it("summarizes physical merch fulfillment (issued vs pending)", () => {
    const draws: Draw[] = [
      { id: "d1", account_id: p1, player_name: "Туз", prize: "hoodie", created_at: "2026-12-10T12:00:00Z", issued_at: "2026-12-11T15:00:00Z" },
      { id: "d2", account_id: p2, player_name: "Дама", prize: "socks", created_at: "2026-12-10T12:05:00Z", issued_at: null },
      { id: "d3", account_id: p2, player_name: "Дама", prize: "pass", created_at: "2026-12-10T12:10:00Z", issued_at: null },
      { id: "d4", account_id: p1, player_name: "Туз", prize: "deck", created_at: "2026-12-10T12:15:00Z", issued_at: "2026-12-12T10:00:00Z" },
    ];

    const summary = wheelFulfillmentSummary(draws);
    expect(summary.merch_won).toBe(3);
    expect(summary.merch_issued).toBe(2);
    expect(summary.merch_pending).toBe(1);
    expect(summary.by_prize.find((row) => row.prize === "socks")).toEqual({
      prize: "socks", won: 1, issued: 0, pending: 1,
    });
    expect(summary.by_prize.find((row) => row.prize === "hoodie")).toEqual({
      prize: "hoodie", won: 1, issued: 1, pending: 0,
    });
  });

  it("carries earlier wins into weekly limits without inflating the selected period", () => {
    const draw = { id: "1", account_id: p1, player_name: "Туз", prize: "pass" as const, created_at: "2026-12-07T10:00:00Z" };
    const weeks = computeWeeklyCapExhaustion(
      [{ ...draw, id: "2", created_at: "2026-12-09T10:00:00Z" },
       { ...draw, id: "3", created_at: "2026-12-14T09:00:00Z" }],
      [{ prize: "pass", weekly_cap: 2 }], [draw],
    );
    expect(weeks[0]).toMatchObject({ draws: 1, material_wins: 1, exhausted_prizes: [{ prize: "pass", draw_number: 2 }] });
    expect(weeks[1].exhausted_prizes).toEqual([]);
  });

  it("tracks weekly cap exhaustion and draws made when caps are depleted", () => {
    const stock = [
      { prize: "pass" as const, weekly_cap: 1 },
      { prize: "discount" as const, weekly_cap: 1 },
      { prize: "socks" as const, weekly_cap: 1 },
      { prize: "deck" as const, weekly_cap: 1 },
      { prize: "shirt" as const, weekly_cap: 1 },
      { prize: "hoodie" as const, weekly_cap: 1 },
    ];
    const draws: Draw[] = [
      { id: "d1", account_id: p1, player_name: "Туз", prize: "pass", created_at: "2026-12-07T10:00:00Z" },
      { id: "d2", account_id: p1, player_name: "Туз", prize: "discount", created_at: "2026-12-07T10:01:00Z" },
      { id: "d3", account_id: p1, player_name: "Туз", prize: "socks", created_at: "2026-12-07T10:02:00Z" },
      { id: "d4", account_id: p1, player_name: "Туз", prize: "deck", created_at: "2026-12-07T10:03:00Z" },
      { id: "d5", account_id: p1, player_name: "Туз", prize: "shirt", created_at: "2026-12-07T10:04:00Z" },
      { id: "d6", account_id: p2, player_name: "Дама", prize: "repeat", created_at: "2026-12-07T10:05:00Z" },
      { id: "d7", account_id: p2, player_name: "Дама", prize: "joke", created_at: "2026-12-07T10:06:00Z" },
    ];

    const weeks = computeWeeklyCapExhaustion(draws, stock);
    expect(weeks).toHaveLength(1);
    expect(weeks[0]).toMatchObject({
      week_start: "2026-12-07T09:00:00.000Z",
      draws: 7,
      spent_spins: 6,
      material_wins: 5,
      draws_with_depleted_caps: 2,
      draws_after_last_material_win: 2,
    });
    expect(weeks[0].exhausted_prizes).toHaveLength(5);
    expect(weeks[0].exhausted_prizes[0]).toEqual({
      prize: "pass",
      weekly_cap: 1,
      hit_at: "2026-12-07T10:00:00Z",
      draw_number: 1,
    });
  });

  it("segments unspent balances into active, inactive, lapsed regulars and never-spun", () => {
    const base = {
      battle_pass_spins: 0, review_spins: 0, game_time_spins: 0,
      referral_spins: 0, return_spins: 0, achievement_spins: 0, locked_achievement_spins: 0,
    };
    const balances: WheelPlayerBalance[] = [
      { ...base, account_id: p1, player_name: "Активный", balance: 3, earned: 5, spent: 2, last_draw_at: "2026-12-10T10:00:00Z" },
      { ...base, account_id: p2, player_name: "Остывший", balance: 4, earned: 4, spent: 0, last_draw_at: null },
      { ...base, account_id: p3, player_name: "Ноль", balance: 0, earned: 2, spent: 2, last_draw_at: "2026-12-10T10:00:00Z" },
    ];

    expect(computeWheelBalanceSegments(balances, {
      activeAccountIds: new Set([p1, p3]),
      lapsedAccountIds: new Set([p2]),
    })).toEqual({
      active_with_balance: { players: 1, spins: 3 },
      inactive_with_balance: { players: 1, spins: 4 },
      lapsed_regulars_with_balance: { players: 1, spins: 4 },
      never_spun_with_balance: { players: 1, spins: 4 },
    });
  });

  it("aggregates timestamped spin grants by source", () => {
    const breakdown = spinGrantBreakdown([
      { account_id: p1, player_name: "Туз", source: "battle_pass", granted_at: "2026-12-08T12:00:00Z" },
      { account_id: p1, player_name: "Туз", source: "battle_pass", granted_at: "2026-12-15T12:00:00Z" },
      { account_id: p2, player_name: "Дама", source: "review", granted_at: "2026-12-09T12:00:00Z" },
    ]);
    expect(breakdown[0]).toMatchObject({ id: "battle_pass", count: 2, players: 1 });
    expect(breakdown.find((x) => x.id === "review")).toMatchObject({ count: 1, players: 1 });
  });
});
