import { reportDay, shiftDay, type Filters } from "./filters";
import { matchesPlayer, type Player } from "./report";

const dayMs = 86_400_000;

export const revenueCategoryLabels = {
  transfer: "Перевод",
  card: "Карта",
  cash: "Наличные",
  unpaid: "Не оплачено / долг",
  free: "Бесплатный вход",
} as const;

export type RevenueCategory = keyof typeof revenueCategoryLabels;

export type RevenueEntry = Player & {
  id: string;
  game_start: string;
  game_title: string;
  ticket_type: "regular" | "duo" | "free" | "discount50" | string;
  free_entry: boolean;
  free_reason: "first_game" | "free_pass" | "waived" | "owner" | string | null;
  tier: string | null;
  ticket_sum: number;
  reentries_count: number;
  reentries_sum: number;
  double_reentries_count: number;
  double_reentries_sum: number;
  addons_count: number;
  addons_sum: number;
  total_sum: number;
  paid: boolean;
  payment_method: "transfer" | "card" | "cash" | null;
  paid_at: string | null;
};

function playerKey(row: Player) {
  return row.account_id ?? `name:${row.player_name.trim().toLocaleLowerCase("ru")}`;
}

function countUniquePlayers(rows: readonly Player[]) {
  return new Set(rows.map(playerKey)).size;
}

export function revenueCategory(row: RevenueEntry): RevenueCategory {
  if (row.total_sum === 0) return "free";
  if (!row.paid) return "unpaid";
  return row.payment_method ?? "unpaid";
}

export function selectRevenue(
  rows: RevenueEntry[],
  filters: Pick<Filters, "q" | "player" | "item" | "game">,
) {
  return rows.filter((row) => matchesPlayer(row, filters)
    && (!filters.item || revenueCategory(row) === filters.item)
    && (!filters.game || Date.parse(row.game_start) === Date.parse(filters.game)));
}

export function revenueSummary(rows: RevenueEntry[]) {
  let billed = 0;
  let collected = 0;
  let unpaid = 0;
  let ticketSum = 0;
  let reentriesSum = 0;
  let doubleReentriesSum = 0;
  let addonsSum = 0;
  let freeCount = 0;

  for (const row of rows) {
    billed += row.total_sum;
    if (row.paid) collected += row.total_sum;
    else unpaid += row.total_sum;
    ticketSum += row.ticket_sum;
    reentriesSum += row.reentries_sum;
    doubleReentriesSum += row.double_reentries_sum;
    addonsSum += row.addons_sum;
    if (row.free_entry || row.total_sum === 0) freeCount++;
  }

  const entries = rows.length;
  const extrasSum = reentriesSum + doubleReentriesSum + addonsSum;

  return {
    billed,
    collected,
    unpaid,
    players: countUniquePlayers(rows),
    entries,
    avgCheck: entries > 0 ? Math.round(billed / entries) : 0,
    extrasSum,
    extrasShare: billed > 0 ? extrasSum / billed : null,
    freeCount,
    ticketSum,
    reentriesSum,
    doubleReentriesSum,
    addonsSum,
  };
}

export function revenueCategoryBreakdown(rows: RevenueEntry[]) {
  const grouped = Map.groupBy(rows, revenueCategory);
  return (Object.keys(revenueCategoryLabels) as RevenueCategory[])
    .map((id) => {
      const items = grouped.get(id) ?? [];
      return {
        id,
        label: revenueCategoryLabels[id],
        count: items.length,
        sum: items.reduce((acc, item) => acc + item.total_sum, 0),
        players: countUniquePlayers(items),
      };
    })
    .sort((a, b) => b.sum - a.sum || b.count - a.count);
}

export function revenueArticleBreakdown(rows: RevenueEntry[]) {
  let ticketCount = 0;
  let ticketSum = 0;
  let reentriesCount = 0;
  let reentriesSum = 0;
  let doubleReentriesCount = 0;
  let doubleReentriesSum = 0;
  let addonsCount = 0;
  let addonsSum = 0;

  for (const row of rows) {
    if (row.ticket_sum > 0) ticketCount++;
    ticketSum += row.ticket_sum;
    reentriesCount += row.reentries_count;
    reentriesSum += row.reentries_sum;
    doubleReentriesCount += row.double_reentries_count;
    doubleReentriesSum += row.double_reentries_sum;
    addonsCount += row.addons_count;
    addonsSum += row.addons_sum;
  }

  return [
    { id: "ticket", label: "Входы", count: ticketCount, sum: ticketSum },
    { id: "reentries", label: "Реэнтри", count: reentriesCount, sum: reentriesSum },
    { id: "double_reentries", label: "Двойные реэнтри", count: doubleReentriesCount, sum: doubleReentriesSum },
    { id: "addons", label: "Аддоны", count: addonsCount, sum: addonsSum },
  ];
}

export function revenueGameBreakdown(rows: RevenueEntry[]) {
  return [...Map.groupBy(rows, (row) => new Date(row.game_start).toISOString())]
    .map(([id, items]) => {
      const summary = revenueSummary(items);
      return {
        id,
        title: items[0].game_title,
        players: summary.players,
        billed: summary.billed,
        collected: summary.collected,
        unpaid: summary.unpaid,
        avgCheck: summary.avgCheck,
        extrasSum: summary.extrasSum,
      };
    })
    .sort((a, b) => b.id.localeCompare(a.id));
}

export function revenuePlayerBreakdown(rows: RevenueEntry[]) {
  return [...Map.groupBy(rows, playerKey)]
    .map(([, items]) => {
      const summary = revenueSummary(items);
      return {
        id: items[0].account_id,
        name: items[0].player_name,
        games: items.length,
        billed: summary.billed,
        collected: summary.collected,
        unpaid: summary.unpaid,
        avgCheck: summary.avgCheck,
      };
    })
    .sort((a, b) => b.billed - a.billed || a.name.localeCompare(b.name, "ru"));
}

export function revenueTimeline(
  rows: readonly RevenueEntry[],
  filters: Pick<Filters, "from" | "to">,
) {
  const from = Date.parse(filters.from);
  const count = Math.round((Date.parse(filters.to) - from) / dayMs) + 1;
  const daysPerBar = count <= 31 ? 1 : Math.ceil(count / 24);
  const bars = Array.from({ length: Math.ceil(count / daysPerBar) }, (_, index) => {
    const offset = index * daysPerBar;
    return {
      from: shiftDay(filters.from, offset),
      to: shiftDay(filters.from, Math.min(count - 1, offset + daysPerBar - 1)),
      count: 0,
    };
  });
  for (const row of rows) {
    const day = Date.parse(reportDay(row.game_start));
    const index = Math.floor((day - from) / dayMs / daysPerBar);
    if (bars[index]) bars[index].count += row.total_sum;
  }
  return bars;
}
