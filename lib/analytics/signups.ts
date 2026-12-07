import type { Filters } from "./filters";
import { matchesPlayer, type Player } from "./report";

export const signupStatusLabels = {
  seated: "Пришёл (посажен)",
  no_show: "Неявка (no-show)",
  cancelled: "Отмена",
  waitlist: "Лист ожидания",
  signed_up: "Записан",
  reserved: "Резерв",
} as const;

export type SignupStatus = keyof typeof signupStatusLabels;

export const LATE_CANCELLATION_HOURS = 3;

export type SignupEventSummary = {
  event_id: string;
  game_start: string;
  game_title: string;
  max_players: number | null;
  buy_in: number;
  signed_up: number;
  seated: number;
  no_show: number;
  cancelled: number;
  waitlist: number;
  reserved: number;
  duo_count: number;
  pass_count: number;
};

export type SignupEntry = Player & {
  id: string;
  event_id: string;
  game_start: string;
  game_title: string;
  status: SignupStatus;
  ticket_type: string;
  use_pass: string;
  created_at: string;
  updated_at: string;
};

export type SignupCancellation = Player & {
  id: string;
  event_id: string | null;
  game_start: string | null;
  game_title: string;
  cancelled_at: string;
  hours_before_start: number | null;
};

const ticketCategoryLabels = {
  regular: "Обычный",
  duo: "1+1 (хозяин)",
  duo_plus_one: "1+1 (+1)",
  pass: "По проходке",
} as const;

type TicketCategory = keyof typeof ticketCategoryLabels;

function playerKey(row: Player) {
  return row.account_id ?? `name:${row.player_name.trim().toLocaleLowerCase("ru")}`;
}

function countUniquePlayers(rows: readonly Player[]) {
  return new Set(rows.map(playerKey)).size;
}

export function selectSignups(
  rows: SignupEntry[],
  filters: Pick<Filters, "q" | "player" | "item" | "game">,
) {
  return rows.filter((row) => matchesPlayer(row, filters)
    && (!filters.item || row.status === filters.item)
    && (!filters.game || Date.parse(row.game_start) === Date.parse(filters.game)));
}

export function selectCancellations(
  rows: SignupCancellation[],
  filters: Pick<Filters, "q" | "player" | "game">,
) {
  return rows.filter((row) => matchesPlayer(row, filters)
    && (!filters.game || (row.game_start !== null && Date.parse(row.game_start) === Date.parse(filters.game))));
}

export function isLateCancellation(row: SignupCancellation): boolean {
  return row.hours_before_start !== null
    && row.hours_before_start >= 0
    && row.hours_before_start <= LATE_CANCELLATION_HOURS;
}

export function signupsSummary(
  events: SignupEventSummary[],
  entries: SignupEntry[],
  cancellations: SignupCancellation[],
) {
  const eventsCount = events.length;
  const totalSeats = events.reduce((acc, event) => acc + (event.max_players ?? 0), 0);
  const seatedCount = entries.filter((row) => row.status === "seated").length;
  const noShowCount = entries.filter((row) => row.status === "no_show").length;
  const decided = seatedCount + noShowCount;
  const cancellationsCount = cancellations.length;
  const lateCancellationsCount = cancellations.filter(isLateCancellation).length;

  return {
    eventsCount,
    totalSeats,
    seatedCount,
    fillRate: totalSeats > 0 ? seatedCount / totalSeats : null,
    showUpRate: decided > 0 ? seatedCount / decided : null,
    noShowCount,
    noShowRate: decided > 0 ? noShowCount / decided : null,
    cancellationsCount,
    lateCancellationsCount,
  };
}

export function signupStatusBreakdown(rows: SignupEntry[]) {
  const grouped = Map.groupBy(rows, (row) => row.status);
  return (Object.keys(signupStatusLabels) as SignupStatus[])
    .map((id) => {
      const items = grouped.get(id) ?? [];
      return {
        id,
        label: signupStatusLabels[id],
        count: items.length,
        players: countUniquePlayers(items),
      };
    })
    .sort((a, b) => b.count - a.count);
}

function ticketCategory(row: SignupEntry): TicketCategory {
  if (row.use_pass === "regular") return "pass";
  if (row.ticket_type === "duo") return "duo";
  if (row.ticket_type === "duo_plus_one") return "duo_plus_one";
  return "regular";
}

export function ticketTypeBreakdown(rows: SignupEntry[]) {
  const grouped = Map.groupBy(rows, ticketCategory);
  return (Object.keys(ticketCategoryLabels) as TicketCategory[])
    .map((id) => {
      const items = grouped.get(id) ?? [];
      return {
        id,
        label: ticketCategoryLabels[id],
        count: items.length,
        players: countUniquePlayers(items),
      };
    })
    .sort((a, b) => b.count - a.count);
}

export function offenderBreakdown(entries: SignupEntry[], cancellations: SignupCancellation[]) {
  type Accumulator = {
    id: string | null;
    name: string;
    noShows: number;
    lateCancellations: number;
    totalCancellations: number;
    seated: number;
  };

  const map = new Map<string, Accumulator>();
  const touch = (row: Player) => {
    const key = playerKey(row);
    let item = map.get(key);
    if (!item) {
      item = {
        id: row.account_id,
        name: row.player_name,
        noShows: 0,
        lateCancellations: 0,
        totalCancellations: 0,
        seated: 0,
      };
      map.set(key, item);
    }
    return item;
  };

  for (const entry of entries) {
    if (entry.status === "no_show") touch(entry).noShows++;
    else if (entry.status === "seated") touch(entry).seated++;
  }

  for (const cancellation of cancellations) {
    const item = touch(cancellation);
    item.totalCancellations++;
    if (isLateCancellation(cancellation)) item.lateCancellations++;
  }

  return [...map.values()]
    .filter((item) => item.noShows > 0 || item.lateCancellations > 0)
    .map((item) => ({
      ...item,
      score: item.noShows * 2 + item.lateCancellations,
    }))
    .sort((a, b) => b.score - a.score
      || b.noShows - a.noShows
      || b.totalCancellations - a.totalCancellations
      || a.name.localeCompare(b.name, "ru"));
}
