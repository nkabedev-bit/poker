import { reportDay, type Filters } from "./filters";
import { matchesPlayer, type Player } from "./report";

const dayMs = 86_400_000;
const weekdayLabels = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"] as const;

export const attendanceSegmentLabels = {
  first: "Первая игра (новички)",
  returning: "2–5 игр",
  regular: "Регуляры (6+ игр)",
  guest: "Без аккаунта",
} as const;

export type AttendanceSegment = keyof typeof attendanceSegmentLabels;

export type AttendanceEntry = Player & {
  game_start: string;
  game_title: string;
  place: number | null;
  knockouts: number;
  rebuys: number;
  early: boolean;
  career_game_number: number;
  next_game_start: string | null;
};

export type LapsedPlayer = {
  account_id: string;
  player_name: string;
  total_games: number;
  last_game_start: string;
  days_since_last: number;
};

function playerKey(row: Player) {
  return row.account_id ?? `name:${row.player_name.trim().toLocaleLowerCase("ru")}`;
}

function countUniquePlayers(rows: readonly Player[]) {
  return new Set(rows.map(playerKey)).size;
}

export function attendanceSegment(row: AttendanceEntry): AttendanceSegment {
  if (!row.account_id) return "guest";
  if (row.career_game_number <= 1) return "first";
  if (row.career_game_number <= 5) return "returning";
  return "regular";
}

export function selectAttendance(
  rows: AttendanceEntry[],
  filters: Pick<Filters, "q" | "player" | "item" | "game">,
) {
  return rows.filter((row) => matchesPlayer(row, filters)
    && (!filters.item || attendanceSegment(row) === filters.item)
    && (!filters.game || Date.parse(row.game_start) === Date.parse(filters.game)));
}

export function attendanceBreakdown(rows: AttendanceEntry[]) {
  const grouped = Map.groupBy(rows, attendanceSegment);
  return (Object.keys(attendanceSegmentLabels) as AttendanceSegment[])
    .map((id) => {
      const items = grouped.get(id) ?? [];
      return {
        id,
        label: attendanceSegmentLabels[id],
        count: items.length,
        players: countUniquePlayers(items),
      };
    })
    .sort((a, b) => b.count - a.count);
}

export function attendanceGameBreakdown(rows: AttendanceEntry[]) {
  return [...Map.groupBy(rows, (row) => new Date(row.game_start).toISOString())]
    .map(([id, items]) => ({
      id,
      title: items[0].game_title,
      players: countUniquePlayers(items),
      newcomers: items.filter((item) => attendanceSegment(item) === "first").length,
      early: items.filter((item) => item.early).length,
      rebuys: items.reduce((sum, item) => sum + item.rebuys, 0),
    }))
    .sort((a, b) => b.id.localeCompare(a.id));
}

export function newcomerConversion(rows: AttendanceEntry[]) {
  const newcomers = rows
    .filter((row) => attendanceSegment(row) === "first")
    .sort((a, b) => Date.parse(b.game_start) - Date.parse(a.game_start));
  const totalNewcomers = newcomers.length;
  let returned = 0;
  let returnedWithin30d = 0;
  for (const row of newcomers) {
    if (!row.next_game_start) continue;
    returned++;
    if (Date.parse(row.next_game_start) - Date.parse(row.game_start) <= 30 * dayMs) {
      returnedWithin30d++;
    }
  }
  return {
    totalNewcomers,
    returned,
    returnedWithin30d,
    rate: totalNewcomers > 0 ? returned / totalNewcomers : null,
    rate30d: totalNewcomers > 0 ? returnedWithin30d / totalNewcomers : null,
    rows: newcomers,
  };
}

export function attendanceWeekdayBreakdown(rows: AttendanceEntry[]) {
  const buckets = weekdayLabels.map((label, dayIndex) => ({
    dayIndex,
    label,
    gameIds: new Set<string>(),
    entries: 0,
  }));
  for (const row of rows) {
    const day = reportDay(row.game_start);
    const utcDay = new Date(Date.parse(`${day}T12:00:00Z`)).getUTCDay();
    const index = (utcDay + 6) % 7;
    buckets[index].gameIds.add(new Date(row.game_start).toISOString());
    buckets[index].entries++;
  }
  return buckets.map(({ dayIndex, label, gameIds, entries }) => {
    const games = gameIds.size;
    return {
      dayIndex,
      label,
      games,
      entries,
      avgPlayers: games > 0 ? Math.round((entries / games) * 10) / 10 : 0,
    };
  });
}
