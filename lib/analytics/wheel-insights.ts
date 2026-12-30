import type { WheelPrize } from "@/lib/battle-pass/public";
import { physicalPrizeOrder, type PhysicalPrize } from "@/lib/battle-pass/physical-prizes";
import type { Draw, Stock } from "./report";
import { spinSourceLabels, spinSourceOrder, type SpinSource, type WheelPlayerBalance } from "./wheel-balances";

export type PrizeCategory = "material" | "non_material" | "repeat" | "joke";

export const wheelTargetProbabilities: Record<WheelPrize, number> = {
  pass: 0.03,
  discount: 0.04,
  socks: 0.03,
  deck: 0.025,
  shirt: 0.008,
  hoodie: 0.005,
  track: 0.07,
  plate: 0.03,
  repeat: 0.08,
  joke: 0.682,
};

export const defaultWeeklyPrizeCaps: Readonly<Record<string, number>> = {
  pass: 3,
  discount: 4,
  socks: 3,
  deck: 3,
  shirt: 1,
  hoodie: 1,
};

const materialPrizeSet = new Set<WheelPrize>(["pass", "discount", "socks", "deck", "shirt", "hoodie"]);
const physicalPrizeSet = new Set<WheelPrize>(physicalPrizeOrder);

// Mirrors public.battle_pass_week(timestamptz): Monday 12:00 Europe/Moscow (09:00 UTC).
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const WHEEL_WEEK_ANCHOR_MS = Date.parse("2026-12-07T09:00:00.000Z");

export function prizeCategory(prize: WheelPrize): PrizeCategory {
  if (prize === "repeat") return "repeat";
  if (prize === "joke") return "joke";
  if (materialPrizeSet.has(prize)) return "material";
  return "non_material";
}

export function isMaterialPrize(prize: WheelPrize): boolean {
  return materialPrizeSet.has(prize);
}

export function isPhysicalPrize(prize: WheelPrize): prize is PhysicalPrize {
  return physicalPrizeSet.has(prize);
}

export function wheelWeekStart(timestamp: string): string {
  const ms = Date.parse(timestamp);
  const weeks = Math.floor((ms - WHEEL_WEEK_ANCHOR_MS) / WEEK_MS);
  return new Date(WHEEL_WEEK_ANCHOR_MS + weeks * WEEK_MS).toISOString();
}

export type WheelFulfillmentByPrize = {
  prize: PhysicalPrize;
  won: number;
  issued: number;
  pending: number;
};

export type WheelFulfillmentSummary = {
  merch_won: number;
  merch_issued: number;
  merch_pending: number;
  by_prize: WheelFulfillmentByPrize[];
};

export function wheelFulfillmentSummary(draws: readonly Draw[]): WheelFulfillmentSummary {
  const counts = new Map<PhysicalPrize, { won: number; issued: number }>();
  for (const prize of physicalPrizeOrder) {
    counts.set(prize, { won: 0, issued: 0 });
  }

  for (const draw of draws) {
    if (!isPhysicalPrize(draw.prize)) continue;
    const bucket = counts.get(draw.prize)!;
    bucket.won += 1;
    if (draw.issued_at) bucket.issued += 1;
  }

  let merch_won = 0;
  let merch_issued = 0;
  const by_prize: WheelFulfillmentByPrize[] = physicalPrizeOrder.map((prize) => {
    const { won, issued } = counts.get(prize)!;
    merch_won += won;
    merch_issued += issued;
    return { prize, won, issued, pending: won - issued };
  });

  return {
    merch_won,
    merch_issued,
    merch_pending: merch_won - merch_issued,
    by_prize,
  };
}

export type CapExhaustionHit = {
  prize: WheelPrize;
  weekly_cap: number;
  hit_at: string;
  draw_number: number;
};

export type WeeklyCapExhaustion = {
  week_start: string;
  draws: number;
  spent_spins: number;
  material_wins: number;
  material_win_rate: number;
  draws_with_depleted_caps: number;
  depleted_share: number;
  draws_after_last_material_win: number;
  exhausted_prizes: CapExhaustionHit[];
};

function resolveWeeklyCaps(stock: readonly Pick<Stock, "prize" | "weekly_cap">[]): Map<WheelPrize, number> {
  const caps = new Map<WheelPrize, number>();
  for (const [prize, cap] of Object.entries(defaultWeeklyPrizeCaps)) {
    caps.set(prize as WheelPrize, cap);
  }
  for (const row of stock) {
    if (row.weekly_cap > 0) caps.set(row.prize, row.weekly_cap);
  }
  return caps;
}

export function computeWeeklyCapExhaustion(
  draws: readonly Draw[],
  stock: readonly Pick<Stock, "prize" | "weekly_cap">[] = [],
  priorDraws: readonly Draw[] = [],
): WeeklyCapExhaustion[] {
  if (draws.length === 0) return [];

  const caps = resolveWeeklyCaps(stock);
  const totalCappedPrizes = caps.size;
  const depletedThreshold = Math.max(1, totalCappedPrizes - 1);

  const chronological = [...draws].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id));
  const byWeek = new Map<string, Draw[]>();
  for (const draw of chronological) {
    const week = wheelWeekStart(draw.created_at);
    const list = byWeek.get(week);
    if (list) list.push(draw);
    else byWeek.set(week, [draw]);
  }

  return [...byWeek.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week_start, weekDraws]) => {
      const wonByPrize = new Map<WheelPrize, number>();
      const exhausted_prizes: CapExhaustionHit[] = [];
      const earlier = priorDraws.filter(draw => wheelWeekStart(draw.created_at) === week_start);
      for (const { prize } of earlier) {
        wonByPrize.set(prize, (wonByPrize.get(prize) ?? 0) + 1);
      }
      let spent_spins = 0;
      let material_wins = 0;
      let draws_with_depleted_caps = 0;
      let lastMaterialIdx = -1;

      for (let i = 0; i < weekDraws.length; i += 1) {
        const draw = weekDraws[i];
        let depletedCount = 0;
        for (const [prize, cap] of caps) {
          if ((wonByPrize.get(prize) ?? 0) >= cap) depletedCount += 1;
        }
        if (depletedCount >= depletedThreshold) {
          draws_with_depleted_caps += 1;
        }

        if (draw.prize !== "repeat") spent_spins += 1;
        if (isMaterialPrize(draw.prize)) {
          material_wins += 1;
          lastMaterialIdx = i;
        }

        const cap = caps.get(draw.prize);
        if (cap !== undefined) {
          const nextCount = (wonByPrize.get(draw.prize) ?? 0) + 1;
          wonByPrize.set(draw.prize, nextCount);
          if (nextCount === cap) {
            exhausted_prizes.push({
              prize: draw.prize,
              weekly_cap: cap,
              hit_at: draw.created_at,
              draw_number: earlier.length + i + 1,
            });
          }
        }
      }

      const drawsCount = weekDraws.length;
      return {
        week_start,
        draws: drawsCount,
        spent_spins,
        material_wins,
        material_win_rate: drawsCount > 0 ? Number((material_wins / drawsCount).toFixed(4)) : 0,
        draws_with_depleted_caps,
        depleted_share: drawsCount > 0 ? Number((draws_with_depleted_caps / drawsCount).toFixed(4)) : 0,
        draws_after_last_material_win: lastMaterialIdx >= 0 ? drawsCount - 1 - lastMaterialIdx : drawsCount,
        exhausted_prizes,
      };
    });
}

export type WheelBalanceSegmentBucket = {
  players: number;
  spins: number;
};

export type WheelBalanceSegments = {
  active_with_balance: WheelBalanceSegmentBucket;
  inactive_with_balance: WheelBalanceSegmentBucket;
  lapsed_regulars_with_balance: WheelBalanceSegmentBucket;
  never_spun_with_balance: WheelBalanceSegmentBucket;
};

export function computeWheelBalanceSegments(
  balances: readonly WheelPlayerBalance[],
  context: {
    activeAccountIds: ReadonlySet<string>;
    lapsedAccountIds: ReadonlySet<string>;
  },
): WheelBalanceSegments {
  const active_with_balance = { players: 0, spins: 0 };
  const inactive_with_balance = { players: 0, spins: 0 };
  const lapsed_regulars_with_balance = { players: 0, spins: 0 };
  const never_spun_with_balance = { players: 0, spins: 0 };

  for (const row of balances) {
    if (row.balance <= 0) continue;
    if (context.activeAccountIds.has(row.account_id)) {
      active_with_balance.players += 1;
      active_with_balance.spins += row.balance;
    } else {
      inactive_with_balance.players += 1;
      inactive_with_balance.spins += row.balance;
    }
    if (context.lapsedAccountIds.has(row.account_id)) {
      lapsed_regulars_with_balance.players += 1;
      lapsed_regulars_with_balance.spins += row.balance;
    }
    if (row.spent === 0) {
      never_spun_with_balance.players += 1;
      never_spun_with_balance.spins += row.balance;
    }
  }

  return {
    active_with_balance,
    inactive_with_balance,
    lapsed_regulars_with_balance,
    never_spun_with_balance,
  };
}

export type WheelSpinGrant = {
  account_id: string;
  player_name: string;
  source: Exclude<SpinSource, "achievement">;
  granted_at: string;
};

export function spinGrantBreakdown(grants: readonly WheelSpinGrant[]) {
  const bySource = new Map<SpinSource, { count: number; players: Set<string> }>();
  for (const source of spinSourceOrder) {
    if (source === "achievement") continue;
    bySource.set(source, { count: 0, players: new Set<string>() });
  }
  for (const grant of grants) {
    const bucket = bySource.get(grant.source);
    if (!bucket) continue;
    bucket.count += 1;
    bucket.players.add(grant.account_id);
  }
  return [...bySource.entries()]
    .map(([id, { count, players }]) => ({
      id,
      label: spinSourceLabels[id],
      count,
      players: players.size,
    }))
    .sort((a, b) => b.count - a.count);
}
