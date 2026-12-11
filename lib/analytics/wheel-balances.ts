import { matchesPlayer } from "./report";
import type { Filters } from "./filters";

export type WheelView = "" | "balances";
export type WheelBalanceFilter = "" | "positive" | "zero" | "all";

export const spinSourceLabels = {
  battle_pass: "Боевой пропуск (3 задания)",
  achievement: "Достижения (за каждые 3)",
  review: "Одобренный отзыв",
  game_time: "Игровое время (15+ ч/нед)",
  referral: "Приведённый друг",
  return: "Возврат после перерыва",
} as const;
export type SpinSource = keyof typeof spinSourceLabels;

export const spinSourceShortLabels: Record<SpinSource, string> = {
  battle_pass: "БП",
  achievement: "Ачивки",
  review: "Отзыв",
  game_time: "Время",
  referral: "Реферал",
  return: "Возврат",
};

export const spinSourceOrder: readonly SpinSource[] = [
  "battle_pass",
  "achievement",
  "review",
  "game_time",
  "referral",
  "return",
];

export type WheelPlayerBalance = {
  account_id: string;
  player_name: string;
  balance: number;
  earned: number;
  spent: number;
  battle_pass_spins: number;
  review_spins: number;
  game_time_spins: number;
  referral_spins: number;
  return_spins: number;
  achievement_spins: number;
  locked_achievement_spins: number;
  last_draw_at: string | null;
};

export type WheelBalanceInputs = {
  battlePassRewards: { account_id: string }[];
  approvedReviews: { account_id: string }[];
  gameTimeAwards: { account_id: string }[];
  attendanceAwards?: { account_id: string; reason: string }[];
  achievements: { account_id: string; starting_count: number; earned_ids: string[] | null }[];
  draws: { account_id: string | null; prize: string; created_at: string }[];
  playerNames: ReadonlyMap<string, string>;
};

// Mirrors public.battle_pass_launch() ('2026-12-07 12:00:00+03') and
// public.lucky_wheel_balance(uuid) in supabase/migrations/20261207000200_wheel_playtime_and_ludoplate.sql.
const BATTLE_PASS_LAUNCH_MS = Date.parse("2026-12-07T12:00:00+03:00");
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function unlockedStartingAchievementSpinsLimit(nowMs: number) {
  const weeksSinceLaunch = Math.floor((nowMs - BATTLE_PASS_LAUNCH_MS) / WEEK_MS);
  return 3 * Math.max(0, 1 + weeksSinceLaunch);
}

export function computeWheelBalances(inputs: WheelBalanceInputs, nowMs = Date.now()): WheelPlayerBalance[] {
  const accounts = new Set<string>();
  const battlePassByAccount = new Map<string, number>();
  const reviewByAccount = new Map<string, number>();
  const gameTimeByAccount = new Map<string, number>();
  const referralByAccount = new Map<string, number>();
  const returnByAccount = new Map<string, number>();
  const achievementByAccount = new Map<string, { unlocked: number; locked: number }>();
  const spentByAccount = new Map<string, number>();
  const lastDrawByAccount = new Map<string, string>();

  for (const { account_id } of inputs.battlePassRewards) {
    accounts.add(account_id);
    battlePassByAccount.set(account_id, (battlePassByAccount.get(account_id) ?? 0) + 1);
  }
  for (const { account_id } of inputs.approvedReviews) {
    accounts.add(account_id);
    reviewByAccount.set(account_id, (reviewByAccount.get(account_id) ?? 0) + 1);
  }
  for (const { account_id } of inputs.gameTimeAwards) {
    accounts.add(account_id);
    gameTimeByAccount.set(account_id, (gameTimeByAccount.get(account_id) ?? 0) + 1);
  }
  for (const { account_id, reason } of inputs.attendanceAwards ?? []) {
    accounts.add(account_id);
    if (reason === "referral") {
      referralByAccount.set(account_id, (referralByAccount.get(account_id) ?? 0) + 1);
    } else {
      returnByAccount.set(account_id, (returnByAccount.get(account_id) ?? 0) + 1);
    }
  }

  const unlockedLimit = unlockedStartingAchievementSpinsLimit(nowMs);
  for (const row of inputs.achievements) {
    const startingSpins = Math.floor(Math.max(0, row.starting_count) / 3);
    const totalAchievementSpins = Math.floor((row.earned_ids?.length ?? 0) / 3);
    const unlockedStarting = Math.min(startingSpins, unlockedLimit);
    const unlocked = (totalAchievementSpins - startingSpins) + unlockedStarting;
    const locked = Math.max(0, startingSpins - unlockedStarting);
    if (unlocked > 0 || locked > 0) {
      accounts.add(row.account_id);
      achievementByAccount.set(row.account_id, { unlocked, locked });
    }
  }

  for (const draw of inputs.draws) {
    if (!draw.account_id) continue;
    accounts.add(draw.account_id);
    if (draw.prize !== "repeat") {
      spentByAccount.set(draw.account_id, (spentByAccount.get(draw.account_id) ?? 0) + 1);
    }
    const prev = lastDrawByAccount.get(draw.account_id);
    if (!prev || Date.parse(draw.created_at) > Date.parse(prev)) {
      lastDrawByAccount.set(draw.account_id, draw.created_at);
    }
  }

  const rows: WheelPlayerBalance[] = [];
  for (const account_id of accounts) {
    const battle_pass_spins = battlePassByAccount.get(account_id) ?? 0;
    const review_spins = reviewByAccount.get(account_id) ?? 0;
    const game_time_spins = gameTimeByAccount.get(account_id) ?? 0;
    const referral_spins = referralByAccount.get(account_id) ?? 0;
    const return_spins = returnByAccount.get(account_id) ?? 0;
    const ach = achievementByAccount.get(account_id) ?? { unlocked: 0, locked: 0 };
    const spent = spentByAccount.get(account_id) ?? 0;
    const earned = battle_pass_spins + review_spins + game_time_spins + referral_spins + return_spins + ach.unlocked;
    const balance = Math.max(0, earned - spent);

    if (earned === 0 && spent === 0 && ach.locked === 0) continue;

    rows.push({
      account_id,
      player_name: inputs.playerNames.get(account_id)?.trim() || "Без имени",
      balance,
      earned,
      spent,
      battle_pass_spins,
      review_spins,
      game_time_spins,
      referral_spins,
      return_spins,
      achievement_spins: ach.unlocked,
      locked_achievement_spins: ach.locked,
      last_draw_at: lastDrawByAccount.get(account_id) ?? null,
    });
  }

  return rows.sort((a, b) =>
    b.balance - a.balance
    || b.locked_achievement_spins - a.locked_achievement_spins
    || b.earned - a.earned
    || a.player_name.localeCompare(b.player_name, "ru"));
}

export function spinsForSource(row: WheelPlayerBalance, source: SpinSource): number {
  switch (source) {
    case "battle_pass": return row.battle_pass_spins;
    case "achievement": return row.achievement_spins;
    case "review": return row.review_spins;
    case "game_time": return row.game_time_spins;
    case "referral": return row.referral_spins;
    case "return": return row.return_spins;
  }
}

export function spinSourceBreakdown(rows: readonly WheelPlayerBalance[]) {
  return spinSourceOrder.map((id) => {
    let count = 0;
    let players = 0;
    for (const row of rows) {
      const value = spinsForSource(row, id);
      if (value > 0) {
        count += value;
        players += 1;
      }
    }
    return { id, label: spinSourceLabels[id], count, players };
  }).sort((a, b) => b.count - a.count);
}

export function effectiveBalanceFilter(
  filters: Pick<Filters, "balanceFilter" | "player" | "q" | "spinSource">,
): Exclude<WheelBalanceFilter, ""> {
  if (filters.balanceFilter) return filters.balanceFilter;
  return filters.player || filters.q || filters.spinSource ? "all" : "positive";
}

export function selectWheelBalances(
  rows: readonly WheelPlayerBalance[],
  filters: Pick<Filters, "q" | "player" | "balanceFilter" | "spinSource">,
) {
  const byPlayer = rows.filter((row) => matchesPlayer(row, filters));
  const bySource = filters.spinSource
    ? byPlayer
        .filter((row) => spinsForSource(row, filters.spinSource as SpinSource) > 0)
        .sort((a, b) =>
          spinsForSource(b, filters.spinSource as SpinSource) - spinsForSource(a, filters.spinSource as SpinSource)
          || b.balance - a.balance
          || a.player_name.localeCompare(b.player_name, "ru"))
    : byPlayer;
  const mode = effectiveBalanceFilter(filters);
  const visible = mode === "positive"
    ? bySource.filter((row) => row.balance > 0)
    : mode === "zero"
      ? bySource.filter((row) => row.balance === 0)
      : bySource;
  return { byPlayer, bySource, visible, mode };
}

export function wheelBalancesSummary(rows: readonly WheelPlayerBalance[]) {
  let totalBalance = 0;
  let playersWithBalance = 0;
  let totalEarned = 0;
  let totalSpent = 0;
  let totalLocked = 0;

  for (const row of rows) {
    totalBalance += row.balance;
    if (row.balance > 0) playersWithBalance += 1;
    totalEarned += row.earned;
    totalSpent += row.spent;
    totalLocked += row.locked_achievement_spins;
  }

  return {
    totalBalance,
    playersWithBalance,
    playersWithZero: rows.length - playersWithBalance,
    totalPlayers: rows.length,
    totalEarned,
    totalSpent,
    totalLocked,
  };
}
