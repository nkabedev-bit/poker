import { reportBounds, reportDay, taskLabelsForPeriod, prizeLabels, type Filters, type ReportPeriod, type ProgressStatus, type RewardMilestone, type TaskId } from "./filters";
import type { WheelPrize } from "@/lib/battle-pass/public";

export type Player = { account_id: string | null; player_name: string };
export type TaskEvent = Player & {
  account_id: string;
  game_start: string;
  game_title: string;
  week_start: string;
  task_id: TaskId;
  result_value: number | null;
};
export type TaskGameProgress = TaskEvent & {
  metric: "knockouts" | "visits" | "place" | "early";
  target: number;
  game_value: number | null;
  games_played: number;
  completed: boolean;
};
export type Reward = Player & { account_id: string; milestone: RewardMilestone; created_at: string; week_start: string };
export type Draw = Player & { id: string; prize: WheelPrize; created_at: string; issued_at?: string | null };
export type Stock = {
  prize: WheelPrize;
  monthly_cap: number;
  weekly_cap: number;
  won: number;
  won_this_week: number | null;
  available_now: number | null;
};
export type Game = { game_start: string; game_title: string; players: number };
export type PlayerGame = Omit<TaskEvent, "task_id" | "result_value"> & {
  game_knockouts: number;
  game_place: number | null;
  game_early: boolean;
  week_knockouts: number;
  week_place: number | null;
  week_early: boolean;
  games_played: number;
};
export type MonthlyStock = Stock & { month_start: string };

export function matchesPlayer(row: Player, filters: Pick<Filters, "q" | "player">) {
  return (!filters.player || row.account_id === filters.player)
    && (!filters.q || row.player_name.toLocaleLowerCase("ru").includes(filters.q.toLocaleLowerCase("ru")));
}

export function selectTasks(rows: TaskEvent[], filters: Filters) {
  return rows.filter((row) => matchesPlayer(row, filters)
    && (!filters.item || row.task_id === filters.item)
    && (!filters.game || Date.parse(row.game_start) === Date.parse(filters.game))
    && (!filters.week || Date.parse(row.week_start) === Date.parse(filters.week)));
}

export function selectDraws(rows: Draw[], filters: Filters) {
  return rows.filter((row) => matchesPlayer(row, filters) && (!filters.item || row.prize === filters.item));
}

export function countPlayers(rows: readonly Player[]) {
  return new Set(rows.flatMap(({ account_id }) => account_id ? [account_id] : [])).size;
}

function breakdown<Row extends Player, Key extends string>(
  rows: Row[],
  labels: Partial<Record<Key, string>>,
  group: (row: Row) => Key,
) {
  const grouped = Map.groupBy(rows, group);
  return (Object.keys(labels) as Key[]).map((id) => {
    const items = grouped.get(id) ?? [];
    return { id, label: labels[id]!, count: items.length, players: countPlayers(items) };
  }).sort((a, b) => b.count - a.count);
}

export function taskBreakdown(rows: TaskEvent[], period: ReportPeriod) {
  return breakdown(rows, taskLabelsForPeriod(period), (row) => row.task_id);
}

export function prizeBreakdown(rows: Draw[]) {
  return breakdown(rows, prizeLabels, (row) => row.prize);
}

export function gameBreakdown(rows: TaskEvent[]) {
  return [...Map.groupBy(rows, (row) => new Date(row.game_start).toISOString())]
    .map(([id, items]) => ({ id, label: items[0].game_title, count: items.length, players: countPlayers(items) }))
    .sort((a, b) => b.id.localeCompare(a.id));
}

export function stockCounts(item: Stock) {
  return {
    remaining: Math.max(0, item.monthly_cap - item.won),
    remainingThisWeek: item.won_this_week === null ? null : Math.max(0, item.weekly_cap - item.won_this_week),
    available: item.available_now,
  };
}

export function isWin(draw: Draw) {
  return draw.prize !== "joke" && draw.prize !== "repeat";
}

export function prizePlayers(draws: Draw[], prize: string) {
  const registered = draws.filter((draw): draw is Draw & { account_id: string } => Boolean(draw.account_id));
  return [...Map.groupBy(registered, (draw) => draw.account_id)]
    .map(([id, entries]) => {
      const hits = entries.filter((draw) => draw.prize === prize);
      return {
        id, name: entries[0].player_name, last: hits[0]?.created_at, count: hits.length, attempts: entries.length,
      };
    })
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ru"));
}

export function rewardRecipients(issued: Reward[]) {
  return [...Map.groupBy(issued, (reward) => reward.account_id)]
    .map(([id, entries]) => {
      const latest = entries.reduce((last, entry) =>
        Date.parse(entry.created_at) > Date.parse(last.created_at) ? entry : last);
      return { id, name: latest.player_name, count: entries.length, last: latest.created_at };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ru"));
}

export function taskStatus(row: TaskGameProgress): ProgressStatus {
  if (row.completed) return "done";
  return (row.result_value ?? 0) > 0 ? "partial" : "none";
}

export function taskProgressReport(rows: TaskGameProgress[], filters: Filters) {
  const bounds = reportBounds(filters);
  const from = Date.parse(bounds.from);
  const to = Date.parse(bounds.to);
  const game = filters.game ? Date.parse(filters.game) : null;
  const week = filters.week ? Date.parse(filters.week) : null;
  const candidates = rows.filter((row) => matchesPlayer(row, filters)
    && (week === null || Date.parse(row.week_start) === week))
    .sort((a, b) => Date.parse(a.game_start) - Date.parse(b.game_start));

  const snapshots: TaskGameProgress[] = [];
  const history: TaskGameProgress[] = [];
  const grouped = Map.groupBy(candidates, (row) => `${row.account_id}:${row.week_start}`);

  for (const entries of grouped.values()) {
    const snapshot = entries.findLast(({ game_start }) => {
      const playedAt = Date.parse(game_start);
      return playedAt >= from && playedAt < to && (game === null || playedAt === game);
    });
    if (!snapshot) continue;

    snapshots.push(snapshot);
    if (filters.player) {
      history.push(...entries.slice(0, entries.indexOf(snapshot) + 1));
    }
  }

  const byProgress = (row: TaskGameProgress) => row.metric === "place"
    ? -(row.result_value ?? Number.MAX_SAFE_INTEGER)
    : (row.result_value ?? 0);
  snapshots.sort((a, b) => Date.parse(b.week_start) - Date.parse(a.week_start)
    || byProgress(b) - byProgress(a) || a.player_name.localeCompare(b.player_name, "ru"));
  history.sort((a, b) => Date.parse(b.game_start) - Date.parse(a.game_start));
  return { snapshots, history };
}

export function pageOf<T>(rows: T[], requested: number, size = 25) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(requested, pages);
  const offset = (page - 1) * size;
  return { rows: rows.slice(offset, offset + size), page, pages, total: rows.length, offset };
}

export function activeDays<T>(rows: T[], timestamp: (row: T) => string) {
  return new Set(rows.map((row) => reportDay(timestamp(row)))).size;
}
