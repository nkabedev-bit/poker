import { describe, expect, it } from "vitest";
import { readFilters } from "@/lib/analytics/filters";
import {
  computeWheelBalances,
  selectWheelBalances,
  spinSourceBreakdown,
  unlockedStartingAchievementSpinsLimit,
  wheelBalancesSummary,
} from "@/lib/analytics/wheel-balances";

const p1 = "00000000-0000-4000-8000-000000000001";
const p2 = "00000000-0000-4000-8000-000000000002";
const p3 = "00000000-0000-4000-8000-000000000003";

describe("Wheel spin balances", () => {
  it("unlocks starting achievement spins in portions of 3 per battle pass week", () => {
    // Before launch (Monday Dec 7, 2026 11:59 MSK)
    expect(unlockedStartingAchievementSpinsLimit(Date.parse("2026-12-07T11:59:59+03:00"))).toBe(0);
    // Week 1 (Dec 7 12:00 MSK .. Dec 14 11:59 MSK)
    expect(unlockedStartingAchievementSpinsLimit(Date.parse("2026-12-07T12:00:00+03:00"))).toBe(3);
    expect(unlockedStartingAchievementSpinsLimit(Date.parse("2026-12-14T11:59:59+03:00"))).toBe(3);
    // Week 2 (Dec 14 12:00 MSK)
    expect(unlockedStartingAchievementSpinsLimit(Date.parse("2026-12-14T12:00:00+03:00"))).toBe(6);
  });

  it("matches public.lucky_wheel_balance across all spin sources and excludes repeat draws from spent", () => {
    const nowMs = Date.parse("2026-12-11T15:00:00+03:00"); // Week 1 -> limit 3 starting spins
    const balances = computeWheelBalances({
      battlePassRewards: [{ account_id: p1 }, { account_id: p1 }, { account_id: p2 }],
      approvedReviews: [{ account_id: p1 }],
      gameTimeAwards: [{ account_id: p2 }],
      attendanceAwards: [
        { account_id: p1, reason: "referral" },
        { account_id: p2, reason: "return" },
      ],
      achievements: [
        // 15 starting achievements = 5 starting spins -> 3 unlocked in week 1, 2 locked; + 1 new spin (18 total -> 6 - 5 = 1) => 4 achievement spins
        { account_id: p1, starting_count: 15, earned_ids: Array.from({ length: 18 }, (_, i) => `a${i}`) },
        // Only 2 achievements, no spins earned
        { account_id: p3, starting_count: 2, earned_ids: ["a1", "a2"] },
      ],
      draws: [
        { account_id: p1, prize: "pass", created_at: "2026-12-10T18:00:00+03:00" },
        { account_id: p1, prize: "repeat", created_at: "2026-12-10T18:01:00+03:00" },
        { account_id: p1, prize: "joke", created_at: "2026-12-10T18:02:00+03:00" },
        { account_id: p2, prize: "socks", created_at: "2026-12-09T12:00:00+03:00" },
        { account_id: p2, prize: "deck", created_at: "2026-12-10T12:00:00+03:00" },
      ],
      playerNames: new Map([[p1, "Туз"], [p2, "Дама"], [p3, "Валет"]]),
    }, nowMs);

    // p3 has 0 earned, 0 spent, 0 locked -> omitted
    expect(balances).toHaveLength(2);
    expect(balances[0]).toEqual({
      account_id: p1,
      player_name: "Туз",
      battle_pass_spins: 2,
      review_spins: 1,
      game_time_spins: 0,
      referral_spins: 1,
      return_spins: 0,
      achievement_spins: 4,
      locked_achievement_spins: 2,
      earned: 8,
      spent: 2, // repeat excluded
      balance: 6,
      last_draw_at: "2026-12-10T18:02:00+03:00",
    });
    expect(balances[1]).toEqual({
      account_id: p2,
      player_name: "Дама",
      battle_pass_spins: 1,
      review_spins: 0,
      game_time_spins: 1,
      referral_spins: 0,
      return_spins: 1,
      achievement_spins: 0,
      locked_achievement_spins: 0,
      earned: 3,
      spent: 2,
      balance: 1,
      last_draw_at: "2026-12-10T12:00:00+03:00",
    });

    expect(wheelBalancesSummary(balances)).toEqual({
      totalBalance: 7,
      playersWithBalance: 2,
      playersWithZero: 0,
      totalPlayers: 2,
      totalEarned: 11,
      totalSpent: 4,
      totalLocked: 2,
    });
  });

  it("defaults to positive balances when unfiltered and shows all matching players when searching", () => {
    const rows = computeWheelBalances({
      battlePassRewards: [{ account_id: p1 }, { account_id: p2 }],
      approvedReviews: [],
      gameTimeAwards: [],
      achievements: [],
      draws: [{ account_id: p2, prize: "joke", created_at: "2026-12-10T12:00:00+03:00" }],
      playerNames: new Map([[p1, "Туз"], [p2, "Дама"]]),
    }, Date.parse("2026-12-11T15:00:00+03:00"));

    const defaultFilters = readFilters({ tab: "wheel", wheelView: "balances" }, "2026-12-11");
    expect(selectWheelBalances(rows, defaultFilters).visible.map((r) => r.account_id)).toEqual([p1]);

    const searchZeroPlayer = readFilters({ tab: "wheel", wheelView: "balances", q: "дама" }, "2026-12-11");
    expect(selectWheelBalances(rows, searchZeroPlayer).visible.map((r) => r.account_id)).toEqual([p2]);

    const explicitZero = readFilters({ tab: "wheel", wheelView: "balances", balanceFilter: "zero" }, "2026-12-11");
    expect(selectWheelBalances(rows, explicitZero).visible.map((r) => r.account_id)).toEqual([p2]);
  });

  it("summarizes spin sources and filters players by a chosen source", () => {
    const rows = computeWheelBalances({
      battlePassRewards: [{ account_id: p1 }, { account_id: p1 }, { account_id: p2 }],
      approvedReviews: [{ account_id: p2 }],
      gameTimeAwards: [],
      attendanceAwards: [{ account_id: p1, reason: "referral" }],
      achievements: [],
      draws: [{ account_id: p2, prize: "joke", created_at: "2026-12-10T12:00:00+03:00" },
        { account_id: p2, prize: "pass", created_at: "2026-12-10T12:05:00+03:00" }],
      playerNames: new Map([[p1, "Туз"], [p2, "Дама"]]),
    }, Date.parse("2026-12-11T15:00:00+03:00"));

    const breakdown = spinSourceBreakdown(rows);
    expect(breakdown[0]).toMatchObject({ id: "battle_pass", count: 3, players: 2 });
    expect(breakdown.find((item) => item.id === "review")).toMatchObject({ count: 1, players: 1 });
    expect(breakdown.find((item) => item.id === "referral")).toMatchObject({ count: 1, players: 1 });

    // Even though p2 has balance 0, filtering by review shows p2 by default
    const reviewFilters = readFilters({ tab: "wheel", wheelView: "balances", spinSource: "review" }, "2026-12-11");
    expect(selectWheelBalances(rows, reviewFilters).visible.map((r) => r.account_id)).toEqual([p2]);
  });
});
